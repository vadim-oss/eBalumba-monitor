import type { ThreatMention } from '../dictionaries/threat-keywords';
import type { LocationMentionOccurrence } from './location-mentions';
import type { TextSegment } from './text-segments';
import { languageDictionary } from '../dictionaries/language-dictionary';

export function mergeAdjacentLocationThreatBlocks(
  segments: TextSegment[],
  text: string,
  threatMentions: ThreatMention[],
  locationMentions: LocationMentionOccurrence[],
): TextSegment[] {
  const merged: TextSegment[] = [];
  for (let index = 0; index < segments.length; index += 1) {
    const current = segments[index];
    if (!isLocationOnly(current, threatMentions, locationMentions)) {
      merged.push(current);
      continue;
    }
    const threatIndex = findFollowingThreatOnly(
      segments,
      index,
      text,
      threatMentions,
      locationMentions,
    );
    if (threatIndex < 0) {
      merged.push(current);
      continue;
    }
    const threat = segments[threatIndex];
    merged.push({
      start: current.start,
      end: threat.end,
      text: text.slice(current.start, threat.end),
    });
    index = threatIndex;
  }
  return merged;
}

/**
 * A clause that is only a shelter or safety instruction (`stay indoors`,
 * `move to higher ground`): it neither carries a hazard nor a place, so it
 * does not break a location header from the hazard line that follows it.
 */
export function isInstructionSegment(text: string): boolean {
  const normalized = text
    .toLocaleLowerCase('en')
    .trim()
    .replace(/[.!?…]+$/u, '')
    .trim();
  if (!normalized) {
    return false;
  }
  return languageDictionary().instructionPhrases.includes(normalized);
}

function findFollowingThreatOnly(
  segments: TextSegment[],
  locationIndex: number,
  text: string,
  threatMentions: ThreatMention[],
  locationMentions: LocationMentionOccurrence[],
): number {
  let previous = segments[locationIndex];
  for (let index = locationIndex + 1; index < segments.length; index += 1) {
    const candidate = segments[index];
    if (isBlankLineGap(text, previous.end, candidate.start)) {
      return -1;
    }
    if (isInstructionSegment(candidate.text)) {
      previous = candidate;
      continue;
    }
    if (isThreatOnly(candidate, threatMentions, locationMentions)) {
      return index;
    }
    return -1;
  }
  return -1;
}

function isLocationOnly(
  segment: TextSegment,
  threatMentions: ThreatMention[],
  locationMentions: LocationMentionOccurrence[],
): boolean {
  if (isInstructionSegment(segment.text)) {
    return false;
  }
  return (
    hasLocation(segment, locationMentions) &&
    !hasThreat(segment, threatMentions)
  );
}

function isThreatOnly(
  segment: TextSegment,
  threatMentions: ThreatMention[],
  locationMentions: LocationMentionOccurrence[],
): boolean {
  if (isInstructionSegment(segment.text)) {
    return false;
  }
  return (
    hasThreat(segment, threatMentions) &&
    !hasLocation(segment, locationMentions)
  );
}

function hasThreat(
  segment: TextSegment,
  threatMentions: ThreatMention[],
): boolean {
  return threatMentions.some(
    (mention) => mention.start >= segment.start && mention.start < segment.end,
  );
}

function hasLocation(
  segment: TextSegment,
  locationMentions: LocationMentionOccurrence[],
): boolean {
  return locationMentions.some(
    (mention) => mention.start >= segment.start && mention.start < segment.end,
  );
}

function isBlankLineGap(text: string, from: number, to: number): boolean {
  return /\n[^\S\n]*\n/.test(text.slice(from, to));
}
