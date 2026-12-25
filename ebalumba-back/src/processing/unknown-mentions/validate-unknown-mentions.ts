import {
  looksLikeSecret,
  redactSensitive,
} from '../../common/logging/redact-sensitive';
import { UnknownSemanticRole, isThreatType } from '../../common/enums';
import { normalizeAliasPhrase } from '../../geo/location-alias-phrase';
import { getActiveThreatDetectionSnapshot } from '../../threat/detection/threat-detection-snapshot.store';
import type { ProcessingState } from '../state/processing-state';
import type { UnknownMention } from './unknown-mention';
import {
  UNKNOWN_MENTION_MAX_CHARS,
  UNKNOWN_MENTION_MIN_CHARS,
  type UnknownMentionFields,
} from '../../ai/schemas/claim-linking.schema';

const THOUGHT_SIGNATURE = /thought\s*signature/i;

export function validateUnknownMentions(
  raw: UnknownMentionFields[] | undefined,
  state: ProcessingState,
): { accepted: UnknownMention[]; rejected: number } {
  const accepted: UnknownMention[] = [];
  let rejected = 0;
  const seen = new Set<string>();
  for (const item of raw ?? []) {
    const validated = validateOneUnknownMention(item, state);
    if (!validated) {
      rejected += 1;
      continue;
    }
    const key = `${validated.start}:${validated.end}:${validated.normalizedText}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    accepted.push(validated);
  }
  return { accepted, rejected };
}

function isWithinMentionLength(value: string): boolean {
  return (
    value.length >= UNKNOWN_MENTION_MIN_CHARS &&
    value.length <= UNKNOWN_MENTION_MAX_CHARS
  );
}

/** Returns the trimmed mention text when it is safe to store, otherwise null. */
function acceptableMentionText(item: UnknownMentionFields): string | null {
  if (!item || typeof item.text !== 'string') {
    return null;
  }
  const text = item.text.trim();
  if (!isWithinMentionLength(text)) {
    return null;
  }
  if (looksLikeSecret(text) || THOUGHT_SIGNATURE.test(text)) {
    return null;
  }
  if (THOUGHT_SIGNATURE.test(item.evidence ?? '')) {
    return null;
  }
  return text;
}

function isValidSpan(start: number, end: number): boolean {
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end > start
  );
}

function isKnownTerm(
  normalizedText: string,
  text: string,
  state: ProcessingState,
): boolean {
  return (
    isKnownLocationAlias(normalizedText, text, state) ||
    isKnownThreatOrModelAlias(normalizedText, text)
  );
}

function redactedEvidence(evidence: string | null | undefined): string {
  const redacted = redactSensitive(evidence ?? '');
  return typeof redacted === 'string' ? redacted : '';
}

function predictedThreatTypeOf(
  item: UnknownMentionFields,
): UnknownMention['predictedThreatType'] {
  const predicted = item.predictedThreatType;
  return predicted != null && isThreatType(predicted) ? predicted : null;
}

export function validateOneUnknownMention(
  item: UnknownMentionFields,
  state: ProcessingState,
): UnknownMention | null {
  const text = acceptableMentionText(item);
  if (text === null) {
    return null;
  }
  const { start, end } = item;
  if (!isValidSpan(start, end)) {
    return null;
  }
  const span = spanFromCurrentMessage(state, start, end, text);
  // A span found in the current message is never reply-only text.
  if (!span) {
    return null;
  }
  const normalizedText = normalizeAliasPhrase(
    item.normalizedText?.trim() || text,
  );
  if (
    !isWithinMentionLength(normalizedText) ||
    isKnownTerm(normalizedText, text, state)
  ) {
    return null;
  }
  if (!Object.values(UnknownSemanticRole).includes(item.semanticRole)) {
    return null;
  }
  return {
    text: span,
    normalizedText,
    start,
    end,
    semanticRole: item.semanticRole,
    predictedThreatType: predictedThreatTypeOf(item),
    confidence: clamp01(item.confidence),
    evidence: redactedEvidence(item.evidence),
  };
}

function spanFromCurrentMessage(
  state: ProcessingState,
  start: number,
  end: number,
  text: string,
): string | null {
  const haystacks = [
    state.message.raw.text || '',
    state.normalization.text || '',
  ];
  for (const haystack of haystacks) {
    if (end > haystack.length) {
      continue;
    }
    const span = haystack.slice(start, end);
    if (span === text) {
      return span;
    }
  }
  return null;
}

function isKnownLocationAlias(
  normalizedText: string,
  text: string,
  state: ProcessingState,
): boolean {
  const haystacks = [
    ...state.extraction.locationMentions.map((item) => item.normalizedPhrase),
    ...state.extraction.locationMentions.map((item) => item.text),
    ...state.location.hits.map((item) => item.normalizedPhrase),
    ...state.location.hits.map((item) => item.alias?.phrase ?? ''),
    ...state.location.aliasHits.map((item) => item.phrase),
  ];
  return haystacks.some((phrase) => {
    if (!phrase) {
      return false;
    }
    return phrase === text || normalizeAliasPhrase(phrase) === normalizedText;
  });
}

function isKnownThreatOrModelAlias(
  normalizedText: string,
  text: string,
): boolean {
  const snapshot = getActiveThreatDetectionSnapshot();
  for (const rule of snapshot.all) {
    if (rule.normalizedExpression === normalizedText) {
      return true;
    }
    if (rule.expression === text) {
      return true;
    }
    if (
      rule.mentionedModels.some(
        (model) =>
          model === text || normalizeAliasPhrase(model) === normalizedText,
      )
    ) {
      return true;
    }
  }
  return false;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}
