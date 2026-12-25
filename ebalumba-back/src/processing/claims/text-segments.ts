import {
  escapeRegExp,
  languageDictionary,
  phraseAlternationSource,
  type LanguageDictionary,
} from '../dictionaries/language-dictionary';

export interface TextSegment {
  start: number;
  end: number;
  text: string;
}

interface SplitPatterns {
  strong: RegExp;
  soft: RegExp;
}

const patternCache = new WeakMap<LanguageDictionary, SplitPatterns>();

/**
 * Clause boundaries from the dictionary: a line break, or a strong
 * punctuation mark followed by whitespace, ends a clause; soft splitters
 * (punctuation such as `,` or words such as `but`) separate clauses only
 * when both sides are independent.
 */
function splitPatterns(): SplitPatterns {
  const dictionary = languageDictionary();
  const cached = patternCache.get(dictionary);
  if (cached) {
    return cached;
  }
  const { strong, soft } = dictionary.segmentSplitters;
  const strongMarks = strong.map(escapeRegExp).join('|');
  const softWords = soft.filter(isWord);
  const softParts = soft.filter((item) => !isWord(item)).map(escapeRegExp);
  if (softWords.length > 0) {
    softParts.push(`\\s+(?:${phraseAlternationSource(softWords)})\\s+`);
  }
  const patterns = {
    strong: new RegExp(`(?:\\r\\n|\\n|\\r)+|(?<=${strongMarks})\\s+`, 'gu'),
    soft: new RegExp(softParts.join('|'), 'giu'),
  };
  patternCache.set(dictionary, patterns);
  return patterns;
}

function isWord(value: string): boolean {
  return /^[\p{L}\p{N}]/u.test(value);
}

export function splitTextSegments(
  text: string,
  isIndependentClause: (slice: string, start: number, end: number) => boolean,
): TextSegment[] {
  const strongParts = splitStrongTextSegments(text);
  const segments: TextSegment[] = [];
  for (const part of strongParts) {
    segments.push(...mergeSoftParts(part, isIndependentClause));
  }
  return segments.filter((segment) => segment.text.trim().length > 0);
}

export function splitStrongTextSegments(text: string): TextSegment[] {
  return splitByPattern(text, 0, splitPatterns().strong).filter(
    (segment) => segment.text.trim().length > 0,
  );
}

function mergeSoftParts(
  segment: TextSegment,
  isIndependentClause: (slice: string, start: number, end: number) => boolean,
): TextSegment[] {
  const parts = splitByPattern(
    segment.text,
    segment.start,
    splitPatterns().soft,
  );
  if (parts.length <= 1) {
    return [segment];
  }
  const merged: TextSegment[] = [];
  let acc = parts[0];
  for (let index = 1; index < parts.length; index += 1) {
    const next = parts[index];
    if (
      isIndependentClause(acc.text, acc.start, acc.end) &&
      isIndependentClause(next.text, next.start, next.end)
    ) {
      merged.push(acc);
      acc = next;
      continue;
    }
    acc = {
      start: acc.start,
      end: next.end,
      text: textBetween(segment, acc.start, next.end),
    };
  }
  merged.push(acc);
  return merged;
}

function textBetween(segment: TextSegment, start: number, end: number): string {
  return segment.text.slice(start - segment.start, end - segment.start);
}

function splitByPattern(
  text: string,
  absoluteStart: number,
  pattern: RegExp,
): TextSegment[] {
  const global = new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(global)) {
    const at = match.index ?? 0;
    if (at > cursor) {
      segments.push({
        start: absoluteStart + cursor,
        end: absoluteStart + at,
        text: text.slice(cursor, at),
      });
    }
    cursor = at + match[0].length;
  }
  if (cursor < text.length || segments.length === 0) {
    segments.push({
      start: absoluteStart + cursor,
      end: absoluteStart + text.length,
      text: text.slice(cursor),
    });
  }
  return segments;
}
