import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MovementDirection,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import {
  CLAIM_EVIDENCE_MAX_CHARS,
  type ResolvedClaim,
} from '../../ai/schemas/resolved-claim.schema';
import { locationFromHit } from '../claims/location-from-hit';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import type {
  StructureParseLocation,
  StructureParseResult,
  StructureParseSection,
  StructureParseThreat,
} from './structure-parse.types';
import type { PhraseMapping } from './parser-config.schema';
import type { SlotCapture, TemplateMatch } from './template-match';
import { remainingAlnumLength } from './template-match';

export interface TextSpan {
  text: string;
  start: number;
  end: number;
}

export function unmatchedResult(reason: string): StructureParseResult {
  return {
    matched: false,
    deterministicFinalizable: false,
    reason,
    sections: [],
    threatMentions: [],
    locations: [],
    movementDirection: null,
    contextOnlyHeaderLocation: false,
    unconsumedText: '',
    unconsumedTextLength: 0,
    diagnostics: [reason],
    claims: [],
    directions: [],
  };
}

export function splitNonEmptyLines(text: string): TextSpan[] {
  const lines: TextSpan[] = [];
  let offset = 0;
  for (const raw of text.split('\n')) {
    const start = offset;
    const end = start + raw.length;
    offset = end + 1;
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const leading = raw.length - raw.trimStart().length;
    lines.push({
      text: trimmed,
      start: start + leading,
      end: start + leading + trimmed.length,
    });
  }
  return lines;
}

export function splitItems(lines: TextSpan[]): TextSpan[] {
  const items: TextSpan[] = [];
  for (const line of lines) {
    let cursor = 0;
    for (const piece of line.text.split(';')) {
      const trimmed = piece.trim();
      if (!trimmed) {
        continue;
      }
      const local = line.text.indexOf(trimmed, cursor);
      items.push({
        text: trimmed,
        start: line.start + local,
        end: line.start + local + trimmed.length,
      });
      cursor = local + trimmed.length;
    }
  }
  return items;
}

export function sectionOf(kind: string, span: TextSpan): StructureParseSection {
  return { kind, start: span.start, end: span.end, text: span.text };
}

export function locationsFromSlots(
  slots: SlotCapture[],
): StructureParseLocation[] {
  return slots
    .filter(
      (slot) =>
        slot.mention &&
        (slot.placeholder === 'TARGET' ||
          slot.placeholder === 'STATE_CONTEXT' ||
          slot.placeholder === 'SPATIAL_REFERENCE'),
    )
    .map((slot) => ({
      start: slot.start,
      end: slot.end,
      text: slot.text,
      role:
        slot.placeholder === 'TARGET'
          ? LocationMentionRole.TARGET
          : slot.placeholder === 'STATE_CONTEXT'
            ? 'CONTEXT'
            : 'SPATIAL_REFERENCE',
      regionId: slot.mention?.resolvedHit?.region.id ?? null,
      ambiguous: !slot.mention?.resolvedHit,
    }));
}

export function threatsFromSlots(slots: SlotCapture[]): StructureParseThreat[] {
  return slots
    .filter(
      (slot): slot is SlotCapture & { phrase: PhraseMapping } =>
        slot.phrase != null && slot.placeholder !== 'SHELTER_PHRASE',
    )
    .map((slot) => ({
      threatType: slot.phrase.threatType,
      start: slot.start,
      end: slot.end,
      text: slot.text,
    }));
}

export function claimFromTargetSlot(input: {
  index: number;
  target: LocationMentionOccurrence;
  threatType: ThreatType;
  kind: SignalKind;
  action: ThreatAction;
  evidenceText: string;
  movementDirection: MovementDirection | null;
  mentionedModels: string[];
  summary: string;
}): ResolvedClaim | null {
  if (!input.target.resolvedHit) {
    return null;
  }
  if (input.threatType === ThreatType.UNKNOWN) {
    return null;
  }
  return {
    index: input.index,
    kind: input.kind,
    action: input.action,
    threatType: input.threatType,
    locationMention: {
      text: input.target.text,
      start: input.target.start,
      end: input.target.end,
      role: LocationMentionRole.TARGET,
    },
    location: locationFromHit(input.target.resolvedHit),
    evidenceText: input.evidenceText.slice(0, CLAIM_EVIDENCE_MAX_CHARS),
    locationConfidence: 1,
    threatConfidence: 1,
    relationConfidence: 1,
    totalConfidence: 1,
    reasoningSummary: input.summary.slice(0, CLAIM_EVIDENCE_MAX_CHARS),
    movementDirection: input.movementDirection,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: input.mentionedModels,
  };
}

export function firstSlot(
  match: TemplateMatch,
  placeholder: SlotCapture['placeholder'],
): SlotCapture | undefined {
  return match.slots.find((slot) => slot.placeholder === placeholder);
}

export function stateIdOf(mention: LocationMentionOccurrence): string | null {
  if (mention.resolvedHit?.region.type === RegionType.STATE) {
    return mention.resolvedHit.region.id;
  }
  return mention.resolvedHit?.state?.id ?? null;
}

export function unconsumedOf(
  text: string,
  matches: TemplateMatch[],
): {
  text: string;
  length: number;
} {
  const chars = text.split('');
  for (const match of matches) {
    for (let i = match.start; i < match.end && i < chars.length; i += 1) {
      chars[i] = ' ';
    }
  }
  const leftover = chars.join('').replace(/\s+/g, ' ').trim();
  return {
    text: leftover,
    length: remainingAlnumLength(leftover, 0, leftover.length),
  };
}

export function directionsFromSlots(slots: SlotCapture[]): MovementDirection[] {
  return slots
    .map((slot) => slot.direction)
    .filter((item): item is NonNullable<typeof item> => item != null);
}

export function versionsCompatible(
  engineVersion: string,
  supportedOutput: readonly string[],
  parserVersion: string | undefined,
  outputSchemaVersion: string | undefined,
): boolean {
  if (parserVersion && parserVersion !== engineVersion) {
    return false;
  }
  if (outputSchemaVersion && !supportedOutput.includes(outputSchemaVersion)) {
    return false;
  }
  return true;
}
