import {
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import { CLAIM_EVIDENCE_MAX_CHARS } from '../../ai/schemas/resolved-claim.schema';
import type { ThreatMention } from '../dictionaries/threat-keywords';
import type { LocationMentionOccurrence } from './location-mentions';

const REGION_SPECIFICITY: Partial<Record<RegionType, number>> = {
  [RegionType.SETTLEMENT]: 3,
  [RegionType.COMMUNITY]: 3,
  [RegionType.DISTRICT]: 3,
  [RegionType.STATE]: 2,
  [RegionType.COUNTRY]: 1,
};

function regionSpecificity(item: LocationMentionOccurrence): number {
  const type = item.resolvedHit?.region.type ?? item.candidates[0]?.region.type;
  return type === undefined ? 0 : (REGION_SPECIFICITY[type] ?? 0);
}

/** Keeps only the most specific resolved location level present in the list. */
export function preferSpecificLocations(
  locations: LocationMentionOccurrence[],
): LocationMentionOccurrence[] {
  const best = Math.max(0, ...locations.map(regionSpecificity));
  if (best === 0) {
    return locations;
  }
  const specific = locations.filter((item) => regionSpecificity(item) === best);
  return specific.length > 0 ? specific : locations;
}

export function hasCountryScopeHint(threat: ThreatMention): boolean {
  return threat.scopeHint === ThreatScope.COUNTRY;
}

/** Drops INFO mentions that overlap a THREAT mention unless every mention pairs with its own location. */
export function dropContextualInfo(
  mentions: ThreatMention[],
  locationCount: number,
): ThreatMention[] {
  const threats = mentions.filter((item) => item.kind === SignalKind.THREAT);
  const infos = mentions.filter((item) => item.kind === SignalKind.INFO);
  if (infos.length === 0 || threats.length === 0) {
    return mentions;
  }
  if (locationCount === mentions.length && mentions.length > 1) {
    return mentions;
  }
  const overlappingInfo = infos.filter((info) =>
    threats.some(
      (threat) => info.start < threat.end && threat.start < info.end,
    ),
  );
  if (overlappingInfo.length === infos.length) {
    return threats;
  }
  return [
    ...threats,
    ...infos.filter((info) => !overlappingInfo.includes(info)),
  ].sort((left, right) => left.start - right.start);
}

function isTypedThreat(item: ThreatMention): boolean {
  return Boolean(item.threatType) && item.threatType !== ThreatType.UNKNOWN;
}

/** Merges each untyped END mention into the nearest typed mention. */
export function attachBareEnds(mentions: ThreatMention[]): ThreatMention[] {
  const bareEnds = mentions.filter(
    (item) => item.action === ThreatAction.END && !isTypedThreat(item),
  );
  if (bareEnds.length === 0) {
    return mentions;
  }
  const others = mentions.filter((item) => !bareEnds.includes(item));
  const used = new Set<ThreatMention>();
  const merged: ThreatMention[] = [];
  for (const end of bareEnds) {
    const typed = others
      .filter((item) => isTypedThreat(item) && !used.has(item))
      .sort(
        (left, right) =>
          Math.abs(left.start - end.start) - Math.abs(right.start - end.start),
      )[0];
    if (typed) {
      used.add(typed);
      merged.push({
        ...typed,
        start: Math.min(end.start, typed.start),
        end: Math.max(end.end, typed.end),
        action: ThreatAction.END,
        text: `${end.text} ${typed.text}`.trim(),
      });
      continue;
    }
    merged.push(end);
  }
  merged.push(...others.filter((item) => !used.has(item)));
  return merged.sort((left, right) => left.start - right.start);
}

export function isInterleavedPairs(
  threats: ThreatMention[],
  locations: LocationMentionOccurrence[],
): boolean {
  if (threats.length !== locations.length || threats.length < 2) {
    return false;
  }
  const events = [
    ...threats.map((item) => ({ start: item.start, kind: 't' as const })),
    ...locations.map((item) => ({ start: item.start, kind: 'l' as const })),
  ].sort((left, right) => left.start - right.start);
  const pattern = events.map((item) => item.kind).join('');
  const count = threats.length;
  return pattern === 'tl'.repeat(count) || pattern === 'lt'.repeat(count);
}

export function inSegment<T extends { start: number; end: number }>(
  items: T[],
  start: number,
  end: number,
): T[] {
  return items.filter((item) => item.start >= start && item.start < end);
}

export function clipEvidence(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= CLAIM_EVIDENCE_MAX_CHARS) {
    return trimmed;
  }
  return trimmed.slice(0, CLAIM_EVIDENCE_MAX_CHARS);
}
