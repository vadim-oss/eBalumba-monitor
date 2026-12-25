import { MovementDirection } from '../../common/enums';
import { findPhraseSpans } from '../../geo/location-alias-phrase';
import {
  languageDictionary,
  type LanguageDictionary,
} from '../dictionaries/language-dictionary';

/** A direction phrase found in a segment, offsets relative to the segment. */
export interface DirectionOccurrence {
  start: number;
  end: number;
  direction: MovementDirection;
}

/** A location mention span relative to the segment, keyed by its absolute offsets. */
export interface RelativeSpan {
  start: number;
  end: number;
  key: string;
}

const OPPOSITE_DIRECTION: Record<MovementDirection, MovementDirection> = {
  [MovementDirection.NORTH]: MovementDirection.SOUTH,
  [MovementDirection.NORTH_EAST]: MovementDirection.SOUTH_WEST,
  [MovementDirection.EAST]: MovementDirection.WEST,
  [MovementDirection.SOUTH_EAST]: MovementDirection.NORTH_WEST,
  [MovementDirection.SOUTH]: MovementDirection.NORTH,
  [MovementDirection.SOUTH_WEST]: MovementDirection.NORTH_EAST,
  [MovementDirection.WEST]: MovementDirection.EAST,
  [MovementDirection.NORTH_WEST]: MovementDirection.SOUTH_EAST,
};

interface DirectionPhrase {
  phrase: string;
  direction: MovementDirection;
}

/** Direction words from the dictionary, phrase lists longest first. */
interface DirectionVocabulary {
  course: string[];
  origin: string[];
  connectors: string[];
  compass: DirectionPhrase[];
}

const vocabularyCache = new WeakMap<LanguageDictionary, DirectionVocabulary>();

function directionVocabulary(): DirectionVocabulary {
  const dictionary = languageDictionary();
  const cached = vocabularyCache.get(dictionary);
  if (cached) {
    return cached;
  }
  const vocabulary: DirectionVocabulary = {
    course: longestFirst(dictionary.coursePhrases),
    origin: longestFirst(dictionary.locationRoles.origin),
    connectors: longestFirst(dictionary.directionConnectors),
    compass: dictionary.compassDirections
      .flatMap((entry) =>
        entry.phrases.map((phrase) => ({
          phrase,
          direction: entry.direction,
        })),
      )
      .sort((left, right) => right.phrase.length - left.phrase.length),
  };
  vocabularyCache.set(dictionary, vocabulary);
  return vocabulary;
}

function longestFirst(values: readonly string[]): string[] {
  return [...values].sort((left, right) => right.length - left.length);
}

/**
 * Course phrases with a compass word right after them (`heading north`,
 * `moving to the northeast`, connectors from the dictionary in between) or
 * right before them (`northbound heading`).
 */
export function findExplicitDirectionOccurrences(
  segmentText: string,
  locationSpans: RelativeSpan[],
): DirectionOccurrence[] {
  const vocabulary = directionVocabulary();
  const found: DirectionOccurrence[] = [];
  for (const course of collectPhraseSpans(segmentText, vocabulary.course)) {
    const before = matchCompassEndingAt(
      segmentText,
      skipHorizontalWhitespaceLeft(segmentText, course.start),
      vocabulary.compass,
    );
    if (before) {
      found.push({
        start: before.start,
        end: course.end,
        direction: before.direction,
      });
    }
    const after = matchCompassAt(
      segmentText,
      skipConnectors(segmentText, course.end, vocabulary.connectors),
      vocabulary.compass,
      locationSpans,
    );
    if (after) {
      found.push({
        start: course.start,
        end: after.end,
        direction: after.direction,
      });
    }
  }
  return found.sort((left, right) => left.start - right.start);
}

/**
 * The side a hazard comes from (`from the west`) gives the opposite heading
 * of travel (EAST). A compass word that starts a longer location name
 * (`from North Bank`) is a place, not a side.
 */
export function findOriginSideDirectionOccurrences(
  segmentText: string,
  locationSpans: RelativeSpan[],
): DirectionOccurrence[] {
  const vocabulary = directionVocabulary();
  const found: DirectionOccurrence[] = [];
  for (const from of collectPhraseSpans(segmentText, vocabulary.origin)) {
    const compass = matchCompassAt(
      segmentText,
      skipConnectors(segmentText, from.end, vocabulary.connectors),
      vocabulary.compass,
      locationSpans,
    );
    if (!compass) {
      continue;
    }
    found.push({
      start: from.start,
      end: compass.end,
      direction: OPPOSITE_DIRECTION[compass.direction],
    });
  }
  return found.sort((left, right) => left.start - right.start);
}

function collectPhraseSpans(
  text: string,
  phrases: string[],
): Array<{ start: number; end: number }> {
  const found: Array<{ start: number; end: number }> = [];
  const ordered = [...phrases].sort(
    (left, right) => right.length - left.length,
  );
  for (const phrase of ordered) {
    for (const span of findPhraseSpans(text, phrase)) {
      if (found.some((item) => overlaps(item, span))) {
        continue;
      }
      found.push(span);
    }
  }
  return found.sort((left, right) => left.start - right.start);
}

/**
 * The longest compass phrase starting at `index` as a whole word, unless a
 * longer location mention starts at the same place (`north bank`).
 */
function matchCompassAt(
  text: string,
  index: number,
  phrases: readonly DirectionPhrase[],
  locationSpans: readonly RelativeSpan[],
): { direction: MovementDirection; end: number } | null {
  const start = skipHorizontalWhitespaceRight(text, index);
  for (const item of phrases) {
    const end = start + item.phrase.length;
    if (
      text.slice(start, end) !== item.phrase ||
      WORD_CHAR.test(text[end] ?? '')
    ) {
      continue;
    }
    const insideLongerPlace = locationSpans.some(
      (span) => span.start === start && span.end > end,
    );
    return insideLongerPlace ? null : { direction: item.direction, end };
  }
  return null;
}

function matchCompassEndingAt(
  text: string,
  end: number,
  phrases: readonly DirectionPhrase[],
): { direction: MovementDirection; start: number } | null {
  for (const item of phrases) {
    const start = end - item.phrase.length;
    if (start < 0 || text.slice(start, end) !== item.phrase) {
      continue;
    }
    if (start > 0 && WORD_CHAR.test(text[start - 1])) {
      continue;
    }
    return { direction: item.direction, start };
  }
  return null;
}

/** Skips whitespace and any run of connector words (`to the`). */
function skipConnectors(
  text: string,
  index: number,
  connectors: readonly string[],
): number {
  let cursor = skipHorizontalWhitespaceRight(text, index);
  let advanced = true;
  while (advanced) {
    advanced = false;
    for (const connector of connectors) {
      const end = cursor + connector.length;
      if (
        text.startsWith(connector, cursor) &&
        !WORD_CHAR.test(text[end] ?? '')
      ) {
        cursor = skipHorizontalWhitespaceRight(text, end);
        advanced = true;
        break;
      }
    }
  }
  return cursor;
}

function skipHorizontalWhitespaceRight(text: string, index: number): number {
  let cursor = index;
  while (cursor < text.length && HORIZONTAL_SPACE.test(text[cursor])) {
    cursor += 1;
  }
  return cursor;
}

function skipHorizontalWhitespaceLeft(text: string, index: number): number {
  let cursor = index;
  while (cursor > 0 && HORIZONTAL_SPACE.test(text[cursor - 1])) {
    cursor -= 1;
  }
  return cursor;
}

function overlaps(
  left: { start: number; end: number },
  right: { start: number; end: number },
): boolean {
  return left.start < right.end && right.start < left.end;
}

const WORD_CHAR = /[\p{L}\p{N}']/u;
const HORIZONTAL_SPACE = /[^\S\n]/u;
