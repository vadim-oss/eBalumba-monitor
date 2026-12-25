import { findLocationPhraseSpans } from './location-alias-phrase';
import { IndexedLocationPhrase } from './location-alias-index';

/** Drop short phrases whose every span is contained in a longer matched phrase. */
export function dropCoveredLocationMatches(
  haystack: string,
  matches: IndexedLocationPhrase[],
): IndexedLocationPhrase[] {
  if (matches.length < 2) {
    return matches;
  }

  const phrases = [...new Set(matches.map((item) => item.normalizedPhrase))];
  const matched = new Set(phrases);
  const spansByPhrase = new Map(
    phrases.map((phrase) => [
      phrase,
      findLocationPhraseSpans(haystack, phrase, (part) => matched.has(part)),
    ]),
  );

  const covered = new Set<string>();
  for (const phrase of phrases) {
    const spans = spansByPhrase.get(phrase) ?? [];
    if (spans.length === 0) {
      continue;
    }
    const fullyCovered = spans.every((span) =>
      phrases.some((other) => {
        if (other === phrase) {
          return false;
        }
        return (spansByPhrase.get(other) ?? []).some(
          (outer) =>
            outer.end - outer.start > span.end - span.start &&
            outer.start <= span.start &&
            span.end <= outer.end,
        );
      }),
    );
    if (fullyCovered) {
      covered.add(phrase);
    }
  }

  if (covered.size === 0) {
    return matches;
  }
  return matches.filter((item) => !covered.has(item.normalizedPhrase));
}
