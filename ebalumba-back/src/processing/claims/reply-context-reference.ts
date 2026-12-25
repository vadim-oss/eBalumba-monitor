import {
  languageDictionary,
  phrasePatternSource,
  type LanguageDictionary,
} from '../dictionaries/language-dictionary';

const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}_])';
const NOT_WORD_AFTER = '(?![\\p{L}\\p{N}_])';

const patternCache = new WeakMap<LanguageDictionary, readonly RegExp[]>();

/**
 * A reply phrased as a continuation of its parent (`same place`, `another
 * one`, `changed course`, `update:`): its meaning depends on the reply
 * context, so it never resolves on its own. The phrases come from the
 * dictionary and are matched as whole words.
 */
export function messageHasReplyReference(text: string): boolean {
  const haystack = text.toLocaleLowerCase('en');
  return referencePatterns().some((pattern) => pattern.test(haystack));
}

function referencePatterns(): readonly RegExp[] {
  const dictionary = languageDictionary();
  const cached = patternCache.get(dictionary);
  if (cached) {
    return cached;
  }
  const patterns = dictionary.replyReferencePhrases.map(
    (phrase) =>
      new RegExp(
        `${NOT_WORD_BEFORE}(?:${phrasePatternSource(phrase)})${NOT_WORD_AFTER}`,
        'u',
      ),
  );
  patternCache.set(dictionary, patterns);
  return patterns;
}
