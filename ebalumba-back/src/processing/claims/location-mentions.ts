import { LocationMentionRole, RegionType } from '../../common/enums';
import { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { findLocationPhraseSpans } from '../../geo/location-alias-phrase';
import type { LocationMentionRoleSource } from './location-mention-roles';
import type { LocationResolutionStage } from './location-selection';

export interface LocationMentionOccurrence {
  start: number;
  end: number;
  text: string;
  normalizedPhrase: string;
  resolvedHit: IndexedLocationPhrase | null;
  candidates: IndexedLocationPhrase[];
  role?: LocationMentionRole;
  roleSource?: LocationMentionRoleSource;
  /** Set when a later selection resolved an ambiguous mention; absent = PRE_LOCAL_RAG. */
  resolutionStage?: LocationResolutionStage;
}

export function buildLocationMentions(input: {
  haystack: string;
  resolved: IndexedLocationPhrase[];
  ambiguous: IndexedLocationPhrase[];
}): LocationMentionOccurrence[] {
  const byPhrase = new Map<string, IndexedLocationPhrase[]>();
  for (const hit of [...input.resolved, ...input.ambiguous]) {
    const list = byPhrase.get(hit.normalizedPhrase) ?? [];
    list.push(hit);
    byPhrase.set(hit.normalizedPhrase, list);
  }
  const mentions: LocationMentionOccurrence[] = [];
  for (const [phrase, hits] of byPhrase) {
    // A part of a hyphenated word counts only when every part was matched.
    const spans = findLocationPhraseSpans(input.haystack, phrase, (part) =>
      byPhrase.has(part),
    );
    const uniqueHits = uniqueByRegion(hits);
    const resolved =
      uniqueHits.length === 1 &&
      input.resolved.some((item) => item.region.id === uniqueHits[0].region.id)
        ? uniqueHits[0]
        : null;
    for (const span of spans) {
      mentions.push({
        start: span.start,
        end: span.end,
        text: input.haystack.slice(span.start, span.end),
        normalizedPhrase: phrase,
        resolvedHit: resolved,
        candidates: uniqueHits,
        role: undefined,
      });
    }
  }
  return collapseOverlappingMentions(
    mentions.sort((left, right) => left.start - right.start),
  );
}

function collapseOverlappingMentions(
  mentions: LocationMentionOccurrence[],
): LocationMentionOccurrence[] {
  const kept: LocationMentionOccurrence[] = [];
  for (const mention of mentions) {
    const overlapIndex = kept.findIndex((item) => overlaps(item, mention));
    if (overlapIndex < 0) {
      kept.push(mention);
      continue;
    }
    kept[overlapIndex] = preferMention(kept[overlapIndex], mention);
  }
  return kept.sort((left, right) => left.start - right.start);
}

function overlaps(
  left: LocationMentionOccurrence,
  right: LocationMentionOccurrence,
): boolean {
  return left.start < right.end && right.start < left.end;
}

function preferMention(
  left: LocationMentionOccurrence,
  right: LocationMentionOccurrence,
): LocationMentionOccurrence {
  const leftLen = left.end - left.start;
  const rightLen = right.end - right.start;
  if (rightLen !== leftLen) {
    return rightLen > leftLen ? right : left;
  }
  return regionRank(right) >= regionRank(left) ? right : left;
}

function regionRank(mention: LocationMentionOccurrence): number {
  const type =
    mention.resolvedHit?.region.type ?? mention.candidates[0]?.region.type;
  if (type === RegionType.SETTLEMENT) {
    return 4;
  }
  if (type === RegionType.COMMUNITY) {
    return 3;
  }
  if (type === RegionType.DISTRICT) {
    return 2;
  }
  if (type === RegionType.STATE) {
    return 1;
  }
  return 0;
}

function uniqueByRegion(
  hits: IndexedLocationPhrase[],
): IndexedLocationPhrase[] {
  const seen = new Set<string>();
  const unique: IndexedLocationPhrase[] = [];
  for (const hit of hits) {
    if (seen.has(hit.region.id)) {
      continue;
    }
    seen.add(hit.region.id);
    unique.push(hit);
  }
  return unique;
}
