import { normalizeMessageText } from '../processing/nodes/normalize-message.node';
import { dropCoveredLocationMatches } from './drop-covered-location-matches';
import {
  disambiguateLocationAliases,
  matchLocationAliases,
} from './location-alias-index';
import { seededLocationAliasIndex } from './testing/seeded-location-alias-index.fixture';

const INDEX = seededLocationAliasIndex();

function placeOf(
  text: string,
  phrase: string,
  defaultStateId: string | null = null,
): string | null {
  const haystack = normalizeMessageText(text).normalizedText;
  const { resolved, ambiguous } = disambiguateLocationAliases({
    matches: dropCoveredLocationMatches(
      haystack,
      matchLocationAliases(INDEX, haystack),
    ),
    normalizedText: haystack,
    defaultStateId,
    sourceId: null,
  });
  if (ambiguous.some((hit) => hit.normalizedPhrase === phrase)) {
    return 'AMBIGUOUS';
  }
  return (
    resolved.find((hit) => hit.normalizedPhrase === phrase)?.region.id ?? null
  );
}

describe('location aliases built from the seed directory', () => {
  it.each([
    ['storm cell over the Lakes', 'the lakes', 'LAKESHIRE'],
    ['hail reported in Nfld', 'nfld', 'NORTHFIELD'],
    ['flooding downtown', 'downtown', 'MIDTOWN'],
    ['high winds near Lakeshier', 'lakeshier', 'LAKESHIRE'],
    [
      'tornado near Lakeshire Harbour',
      'lakeshire harbour',
      'LAKESHIRE_HARBOUR',
    ],
  ])('resolves %j through %j to %s', (text, phrase, code) => {
    expect(placeOf(text, phrase)).toBe(code);
  });

  it('prefers the Riverton town centre over the Riverton village', () => {
    expect(placeOf('tornado spotted near Riverton', 'riverton')).toBe(
      'RIVERTON',
    );
  });

  it('keeps the three Millbrook villages ambiguous', () => {
    expect(placeOf('hail over Millbrook', 'millbrook')).toBe('AMBIGUOUS');
  });
});
