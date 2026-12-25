import { normalizeApostrophes, normalizeRegionName } from './region-name';
import { languageDictionary } from '../processing/dictionaries/language-dictionary';

const WORD_CHAR_PATTERN = /[\p{L}\p{N}'\u02BC]/u;

/** A word with hyphenated parts, such as a route `westhaven-lakeshire`. */
const LOCATION_WORD_PATTERN =
  /[\p{L}\p{N}'\u02BC]+(?:-[\p{L}\p{N}'\u02BC]+)*/gu;

export function normalizeAliasPhrase(value: string): string {
  return normalizeRegionName(normalizeApostrophes(value));
}

export function aliasFirstToken(normalizedPhrase: string): string {
  const [token] = normalizedPhrase.split(' ').filter(Boolean);
  return token ?? '';
}

/**
 * A bare administrative unit word (`district`, `town`) from the dictionary:
 * it names no particular place, so it is never indexed as a location.
 */
export function isGenericAliasPhrase(normalizedPhrase: string): boolean {
  return languageDictionary().adminUnitWords.some(
    (entry) => entry.word === normalizedPhrase,
  );
}

export function findPhraseSpans(
  normalizedText: string,
  normalizedPhrase: string,
): Array<{ start: number; end: number }> {
  if (!normalizedPhrase) {
    return [];
  }
  const spans: Array<{ start: number; end: number }> = [];
  let from = 0;
  while (from <= normalizedText.length) {
    const index = normalizedText.indexOf(normalizedPhrase, from);
    if (index < 0) {
      break;
    }
    const before = index === 0 ? '' : normalizedText[index - 1];
    const afterIndex = index + normalizedPhrase.length;
    const after =
      afterIndex >= normalizedText.length ? '' : normalizedText[afterIndex];
    const beforeOk = !before || !WORD_CHAR_PATTERN.test(before);
    const afterOk = !after || !WORD_CHAR_PATTERN.test(after);
    if (beforeOk && afterOk) {
      spans.push({ start: index, end: afterIndex });
      from = afterIndex;
      continue;
    }
    from = index + 1;
  }
  return spans;
}

export function phraseMatchesText(
  normalizedText: string,
  normalizedPhrase: string,
): boolean {
  return findPhraseSpans(normalizedText, normalizedPhrase).length > 0;
}

/**
 * Tokens for location lookup: a hyphenated word is kept whole (its alias is
 * indexed under the whole word) and also split into its parts (routes such as
 * `westhaven-lakeshire`). Threat and direction matching keep tokenizeNormalizedText.
 */
export function tokenizeLocationText(normalizedText: string): string[] {
  const tokens: string[] = [];
  for (const match of normalizedText.matchAll(LOCATION_WORD_PATTERN)) {
    const word = match[0];
    tokens.push(word);
    if (word.includes('-')) {
      tokens.push(...word.split('-').filter((part) => part.length > 0));
    }
  }
  return tokens;
}

/**
 * Spans of a location phrase. Unlike findPhraseSpans, a hyphen between
 * letters joins one word: a part of a hyphenated word matches only when every
 * part is a known location (a route `westhaven-lakeshire`), so `oakridge`
 * inside the street name `oakridge-mill-lane` does not.
 */
export function findLocationPhraseSpans(
  normalizedText: string,
  normalizedPhrase: string,
  isKnownLocationPhrase: (phrase: string) => boolean,
): Array<{ start: number; end: number }> {
  return findPhraseSpans(normalizedText, normalizedPhrase).filter((span) =>
    compoundPartAllowed(normalizedText, span, isKnownLocationPhrase),
  );
}

function compoundPartAllowed(
  text: string,
  span: { start: number; end: number },
  isKnownLocationPhrase: (phrase: string) => boolean,
): boolean {
  let start = span.start;
  while (isJoiningHyphen(text, start - 1)) {
    start -= 1;
    while (start > 0 && WORD_CHAR_PATTERN.test(text[start - 1])) {
      start -= 1;
    }
  }
  let end = span.end;
  while (isJoiningHyphen(text, end)) {
    end += 1;
    while (end < text.length && WORD_CHAR_PATTERN.test(text[end])) {
      end += 1;
    }
  }
  if (start === span.start && end === span.end) {
    return true;
  }
  return text
    .slice(start, end)
    .split('-')
    .every((part) => part.length > 0 && isKnownLocationPhrase(part));
}

/** A hyphen with word characters on both sides. */
function isJoiningHyphen(text: string, index: number): boolean {
  return (
    text[index] === '-' &&
    WORD_CHAR_PATTERN.test(text[index - 1] ?? '') &&
    WORD_CHAR_PATTERN.test(text[index + 1] ?? '')
  );
}

export function tokenizeNormalizedText(normalizedText: string): string[] {
  return normalizedText
    .split(/[^\p{L}\p{N}'\u02BC]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}
