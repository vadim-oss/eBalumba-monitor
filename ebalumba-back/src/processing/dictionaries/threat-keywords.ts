import {
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import { tokenizeNormalizedText } from '../../geo/location-alias-phrase';
import {
  CompiledThreatDetectionRule,
  CompiledThreatDetectionSnapshot,
  matchExactRuleSpans,
} from '../../threat/detection/threat-detection-rule-compiler';
import { getActiveThreatDetectionSnapshot } from '../../threat/detection/threat-detection-snapshot.store';

export interface DeterministicExtraction {
  action: ThreatAction;
  threatType: ThreatType | null;
  kind: SignalKind;
  matchedRules: string[];
}

export interface ThreatMention {
  start: number;
  end: number;
  text: string;
  kind: SignalKind;
  action: ThreatAction;
  threatType: ThreatType | null;
  infoHorizon: InfoHorizon | null;
  scopeHint: ThreatScope | null;
  /** Names of named hazard systems in the phrase, such as a named storm ("Storm Ada"). */
  mentionedModels: string[];
  matchedRule: string;
  priority: number;
  specificity: number;
}

export const THREAT_TYPE_PARENT: Partial<Record<ThreatType, ThreatType>> = {
  [ThreatType.STORM_WIND]: ThreatType.STORM,
  [ThreatType.STORM_HAIL]: ThreatType.STORM,
  [ThreatType.STORM_TORNADO]: ThreatType.STORM,
  [ThreatType.STORM_LIGHTNING]: ThreatType.STORM,
  [ThreatType.FLOOD_RIVER]: ThreatType.FLOOD,
  [ThreatType.FLOOD_FLASH]: ThreatType.FLOOD,
  [ThreatType.FLOOD_COASTAL]: ThreatType.FLOOD,
  [ThreatType.FLOOD_SURGE]: ThreatType.FLOOD,
};

function isMoreSpecificThreatType(
  candidate: ThreatType | null,
  generic: ThreatType | null,
): boolean {
  if (!candidate || !generic || candidate === generic) {
    return false;
  }
  let current: ThreatType | undefined = candidate;
  while (current) {
    const parent: ThreatType | undefined = THREAT_TYPE_PARENT[current];
    if (!parent) {
      return false;
    }
    if (parent === generic) {
      return true;
    }
    current = parent;
  }
  return false;
}

function areRelatedThreatTypes(
  left: ThreatType | null,
  right: ThreatType | null,
): boolean {
  if (!left || !right) {
    return false;
  }
  return (
    left === right ||
    isMoreSpecificThreatType(left, right) ||
    isMoreSpecificThreatType(right, left)
  );
}

export function extractThreatMentions(
  text: string,
  snapshot: CompiledThreatDetectionSnapshot = getActiveThreatDetectionSnapshot(),
): ThreatMention[] {
  const raw: ThreatMention[] = [];
  const seenExact = new Set<string>();
  for (const token of tokenizeNormalizedText(text)) {
    if (seenExact.has(token)) {
      continue;
    }
    seenExact.add(token);
    for (const rule of snapshot.exactByFirstToken.get(token) ?? []) {
      for (const span of matchExactRuleSpans(text, rule)) {
        raw.push(mentionFromRule(rule, span.start, span.end, span.text));
      }
    }
  }
  for (const rule of snapshot.regexRules) {
    if (!rule.pattern) {
      continue;
    }
    rule.pattern.lastIndex = 0;
    for (const match of text.matchAll(rule.pattern)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      raw.push(mentionFromRule(rule, start, end, match[0]));
    }
    rule.pattern.lastIndex = 0;
  }
  return mergeRelatedThreatMentions(text, mergeOverlappingMentions(raw));
}

/**
 * The message-level reading of the threat mentions of one text: END wins
 * over START, the most specific typed THREAT mention gives the type, a text
 * with only INFO mentions is INFO; null when there are no mentions.
 */
export function summarizeThreatMentions(
  mentions: ThreatMention[],
): DeterministicExtraction | null {
  if (mentions.length === 0) {
    return null;
  }
  const matchedRules = [...new Set(mentions.map((item) => item.matchedRule))];
  const action = mentions.some((item) => item.action === ThreatAction.END)
    ? ThreatAction.END
    : ThreatAction.START;
  const typed = mentions
    .filter(
      (item) =>
        item.kind === SignalKind.THREAT &&
        item.threatType &&
        item.threatType !== ThreatType.UNKNOWN,
    )
    .sort(compareMentions)[0];
  if (typed?.threatType) {
    return {
      action,
      threatType: typed.threatType,
      kind: SignalKind.THREAT,
      matchedRules,
    };
  }
  const infoOnly = mentions.every((item) => item.kind === SignalKind.INFO);
  if (infoOnly && action !== ThreatAction.END) {
    const typedInfo = [...mentions].sort(compareMentions)[0];
    return {
      action: ThreatAction.UNKNOWN,
      threatType: typedInfo?.threatType ?? null,
      kind: SignalKind.INFO,
      matchedRules,
    };
  }
  return {
    action,
    threatType: ThreatType.UNKNOWN,
    kind: SignalKind.THREAT,
    matchedRules,
  };
}

function mentionFromRule(
  rule: CompiledThreatDetectionRule,
  start: number,
  end: number,
  text: string,
): ThreatMention {
  return {
    start,
    end,
    text,
    kind: rule.kind,
    action: rule.action,
    threatType: rule.threatType,
    infoHorizon: rule.infoHorizon,
    scopeHint: rule.scopeHint,
    mentionedModels: rule.mentionedModels ?? [],
    matchedRule: rule.expression,
    priority: rule.priority,
    specificity: rule.specificity,
  };
}

function mergeRelatedThreatMentions(
  text: string,
  mentions: ThreatMention[],
): ThreatMention[] {
  const sorted = [...mentions].sort((left, right) => left.start - right.start);
  const kept: ThreatMention[] = [];
  for (const mention of sorted) {
    const relatedIndex = kept.findIndex((item) =>
      areAdjacentRelatedMentions(text, item, mention),
    );
    if (relatedIndex < 0) {
      kept.push(mention);
      continue;
    }
    const current = kept[relatedIndex];
    const merged = preferMention(current, mention);
    const start = Math.min(current.start, mention.start);
    const end = Math.max(current.end, mention.end);
    kept[relatedIndex] = {
      ...merged,
      start,
      end,
      text: text.slice(start, end),
    };
  }
  return kept.sort((left, right) => left.start - right.start);
}

function areAdjacentRelatedMentions(
  text: string,
  left: ThreatMention,
  right: ThreatMention,
): boolean {
  if (left.kind !== SignalKind.THREAT || right.kind !== SignalKind.THREAT) {
    return false;
  }
  if (!areRelatedThreatTypes(left.threatType, right.threatType)) {
    return false;
  }
  const gapStart = Math.min(left.end, right.end);
  const gapEnd = Math.max(left.start, right.start);
  if (gapEnd <= gapStart) {
    return true;
  }
  const gap = text.slice(gapStart, gapEnd);
  return /^[\s,.\-–—:'"]*$/u.test(gap);
}

function mergeOverlappingMentions(mentions: ThreatMention[]): ThreatMention[] {
  const sorted = [...mentions].sort((left, right) => {
    if (left.start !== right.start) {
      return left.start - right.start;
    }
    return right.end - left.end;
  });
  const kept: ThreatMention[] = [];
  for (const mention of sorted) {
    const overlapIndex = kept.findIndex((item) => overlaps(item, mention));
    if (overlapIndex < 0) {
      kept.push(mention);
      continue;
    }
    kept[overlapIndex] = preferMention(kept[overlapIndex], mention);
  }
  return kept.sort((left, right) => left.start - right.start);
}

function overlaps(left: ThreatMention, right: ThreatMention): boolean {
  return left.start < right.end && right.start < left.end;
}

function preferMention(
  current: ThreatMention,
  incoming: ThreatMention,
): ThreatMention {
  const endWins =
    current.action === ThreatAction.END || incoming.action === ThreatAction.END
      ? {
          ...preferTyped(current, incoming),
          action: ThreatAction.END,
        }
      : preferTyped(current, incoming);
  if (
    current.kind === SignalKind.INFO &&
    incoming.kind === SignalKind.THREAT &&
    incoming.threatType
  ) {
    return { ...incoming, action: endWins.action };
  }
  if (
    incoming.kind === SignalKind.INFO &&
    current.kind === SignalKind.THREAT &&
    current.threatType
  ) {
    return { ...current, action: endWins.action };
  }
  return endWins;
}

function preferTyped(left: ThreatMention, right: ThreatMention): ThreatMention {
  const ranked = compareMentions(right, left);
  if (ranked < 0) {
    return right;
  }
  if (ranked > 0) {
    return left;
  }
  return right.end - right.start >= left.end - left.start ? right : left;
}

function compareMentions(left: ThreatMention, right: ThreatMention): number {
  if (right.specificity !== left.specificity) {
    return right.specificity - left.specificity;
  }
  if (right.priority !== left.priority) {
    return right.priority - left.priority;
  }
  return 0;
}
