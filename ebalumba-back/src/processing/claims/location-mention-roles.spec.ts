import { LocationMentionRole } from '../../common/enums';
import { findPhraseSpans } from '../../geo/location-alias-phrase';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import type { LocationMentionOccurrence } from './location-mentions';
import {
  assignLocationMentionRoles,
  isCompassDirectionPhrase,
  LocationMentionRoleSource,
} from './location-mention-roles';
import { languageDictionary } from '../dictionaries/language-dictionary';

function haystackOf(text: string): string {
  return normalizeMessageText(text).normalizedText;
}

function mentionsFor(
  text: string,
  phrases: string[],
): LocationMentionOccurrence[] {
  const haystack = haystackOf(text);
  const mentions: LocationMentionOccurrence[] = [];
  for (const phrase of phrases) {
    for (const span of findPhraseSpans(haystack, phrase)) {
      mentions.push({
        start: span.start,
        end: span.end,
        text: haystack.slice(span.start, span.end),
        normalizedPhrase: phrase,
        resolvedHit: null,
        candidates: [],
      });
    }
  }
  return mentions.sort((left, right) => left.start - right.start);
}

function rolesOf(text: string, phrases: string[]) {
  const haystack = haystackOf(text);
  return assignLocationMentionRoles(haystack, mentionsFor(text, phrases));
}

function roleOf(
  result: ReturnType<typeof rolesOf>,
  phrase: string,
): LocationMentionOccurrence | undefined {
  return result.find((item) => item.normalizedPhrase === phrase);
}

describe('assignLocationMentionRoles', () => {
  it.each(['past', 'via', 'through'])(
    'marks a town after "%s" as VIA and the destination as TARGET',
    (marker) => {
      const result = rolesOf(
        `3 storm cells ${marker} Coldwater toward Riverton`,
        ['coldwater', 'riverton'],
      );
      expect(roleOf(result, 'coldwater')).toMatchObject({
        role: LocationMentionRole.VIA,
        roleSource: LocationMentionRoleSource.PATH,
      });
      expect(roleOf(result, 'riverton')).toMatchObject({
        role: LocationMentionRole.TARGET,
      });
    },
  );

  it('keeps two named towns as TARGET when there is no route', () => {
    const result = rolesOf('Hail Riverton and Coldwater', [
      'riverton',
      'coldwater',
    ]);
    expect(result.map((item) => item.role)).toEqual([
      LocationMentionRole.TARGET,
      LocationMentionRole.TARGET,
    ]);
    expect(
      result.every(
        (item) => item.roleSource === LocationMentionRoleSource.DEFAULT,
      ),
    ).toBe(true);
  });

  it('does not treat "from the south" as an origin location', () => {
    const result = rolesOf('Tornado approaching Riverton from the south.', [
      'riverton',
    ]);
    expect(result).toEqual([
      expect.objectContaining({
        normalizedPhrase: 'riverton',
        role: LocationMentionRole.TARGET,
      }),
    ]);
  });

  it('treats a place whose name starts with a compass word as a place', () => {
    const result = rolesOf('Storm from North Bank toward Midtown', [
      'north bank',
      'midtown',
    ]);
    expect(roleOf(result, 'north bank')?.role).toBe(LocationMentionRole.ORIGIN);
    expect(roleOf(result, 'midtown')?.role).toBe(LocationMentionRole.TARGET);
  });

  it('marks origin and target for "from ... to ..."', () => {
    const result = rolesOf('Wildfire from Ashford to Thornbury', [
      'ashford',
      'thornbury',
    ]);
    expect(roleOf(result, 'ashford')).toMatchObject({
      role: LocationMentionRole.ORIGIN,
      roleSource: LocationMentionRoleSource.PATH,
    });
    expect(roleOf(result, 'thornbury')).toMatchObject({
      role: LocationMentionRole.TARGET,
      roleSource: LocationMentionRoleSource.PATH,
    });
  });

  it('marks origin and target for "out of ... in the direction of ..."', () => {
    const result = rolesOf(
      'Smoke out of Ashford in the direction of Thornbury',
      ['ashford', 'thornbury'],
    );
    expect(roleOf(result, 'ashford')?.role).toBe(LocationMentionRole.ORIGIN);
    expect(roleOf(result, 'thornbury')?.role).toBe(LocationMentionRole.TARGET);
  });

  it('marks VIA then TARGET for "through ... heading to ..."', () => {
    const result = rolesOf(
      'Storm cells through Kestrel Point heading to Highmoor',
      ['kestrel point', 'highmoor'],
    );
    expect(roleOf(result, 'kestrel point')?.role).toBe(LocationMentionRole.VIA);
    expect(roleOf(result, 'highmoor')?.role).toBe(LocationMentionRole.TARGET);
  });

  it('returns UNSET roles for an unknown route with two locations', () => {
    const result = rolesOf('Storm moving Riverton Coldwater', [
      'riverton',
      'coldwater',
    ]);
    expect(
      result.every(
        (item) => item.roleSource === LocationMentionRoleSource.UNSET,
      ),
    ).toBe(true);
    expect(result.every((item) => item.role == null)).toBe(true);
  });

  it('locks a single location after "through" as VIA, not DEFAULT TARGET', () => {
    const result = rolesOf('Storm through Riverton', ['riverton']);
    expect(result).toEqual([
      expect.objectContaining({
        normalizedPhrase: 'riverton',
        role: LocationMentionRole.VIA,
        roleSource: LocationMentionRoleSource.PATH,
      }),
    ]);
  });

  it('locks a single location after "from" as ORIGIN, not DEFAULT TARGET', () => {
    const result = rolesOf('Storm from Riverton', ['riverton']);
    expect(result).toEqual([
      expect.objectContaining({
        normalizedPhrase: 'riverton',
        role: LocationMentionRole.ORIGIN,
        roleSource: LocationMentionRoleSource.PATH,
      }),
    ]);
  });

  it('does not spread VIA into the next strong sentence', () => {
    const result = rolesOf('Storm through Riverton. Flash flood Lakeshire.', [
      'riverton',
      'lakeshire',
    ]);
    expect(roleOf(result, 'riverton')).toMatchObject({
      role: LocationMentionRole.VIA,
      roleSource: LocationMentionRoleSource.PATH,
    });
    expect(roleOf(result, 'lakeshire')).toMatchObject({
      role: LocationMentionRole.TARGET,
      roleSource: LocationMentionRoleSource.DEFAULT,
    });
  });

  it('does not spread VIA across a newline strong boundary', () => {
    const result = rolesOf('Storm through Riverton\nFlash flood Lakeshire.', [
      'riverton',
      'lakeshire',
    ]);
    expect(roleOf(result, 'riverton')).toMatchObject({
      role: LocationMentionRole.VIA,
      roleSource: LocationMentionRoleSource.PATH,
    });
    expect(roleOf(result, 'lakeshire')).toMatchObject({
      role: LocationMentionRole.TARGET,
      roleSource: LocationMentionRoleSource.DEFAULT,
    });
  });
});

/**
 * The route `storm cell moving from Westhaven toward Lakeshire via
 * Highmoor` must give ORIGIN=Westhaven, VIA=Highmoor, TARGET=Lakeshire in
 * every order of its three phrases and with every route word of the
 * dictionary.
 */
describe('assignLocationMentionRoles over every route ordering', () => {
  const roles = languageDictionary().locationRoles;
  const PLACES = ['westhaven', 'highmoor', 'lakeshire'];
  const DEFAULT_WORDS = { origin: 'from', via: 'via', target: 'toward' };
  // Bare prepositions that move a hazard (`to`, `into`) count as targets in a route.
  const MOVEMENT_BARE_TARGETS = roles.bareTarget.filter((word) =>
    ['to', 'into'].includes(word),
  );

  type Words = typeof DEFAULT_WORDS;
  const phrasesOf = (words: Words) => [
    `${words.origin} Westhaven`,
    `${words.via} Highmoor`,
    `${words.target} Lakeshire`,
  ];
  const ORDERINGS = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const sentences = (words: Words) =>
    ORDERINGS.map(
      (order) =>
        `Storm cell ${order.map((index) => phrasesOf(words)[index]).join(' ')}`,
    );

  const cases = [
    ...roles.origin.map((origin) => ({ ...DEFAULT_WORDS, origin })),
    ...[...roles.via, ...roles.crossing].map((via) => ({
      ...DEFAULT_WORDS,
      via,
    })),
    ...[...roles.target, ...MOVEMENT_BARE_TARGETS].map((target) => ({
      ...DEFAULT_WORDS,
      target,
    })),
  ].flatMap((words) => sentences(words));

  it('covers every origin, via, crossing and target word of the dictionary', () => {
    const joined = cases.join(' | ');
    for (const word of [
      ...roles.origin,
      ...roles.via,
      ...roles.crossing,
      ...roles.target,
    ]) {
      expect(joined).toContain(` ${word} `);
    }
  });

  it.each(cases)('%s', (text) => {
    const result = rolesOf(text, PLACES);
    expect({
      origin: roleOf(result, 'westhaven')?.role,
      via: roleOf(result, 'highmoor')?.role,
      target: roleOf(result, 'lakeshire')?.role,
    }).toEqual({
      origin: LocationMentionRole.ORIGIN,
      via: LocationMentionRole.VIA,
      target: LocationMentionRole.TARGET,
    });
    expect(roleOf(result, 'westhaven')?.roleSource).toBe(
      LocationMentionRoleSource.PATH,
    );
    expect(roleOf(result, 'highmoor')?.roleSource).toBe(
      LocationMentionRoleSource.PATH,
    );
  });

  it.each([
    'storm cell moving from Westhaven toward Lakeshire via Highmoor',
    'storm cell moving from Westhaven via Highmoor toward Lakeshire',
    'Storm cell moving toward Lakeshire from Westhaven via Highmoor',
    'Storm cell heading to Lakeshire through Highmoor, coming from Westhaven',
    'Storm cell out of Westhaven past Highmoor to Lakeshire',
    'Storm cell from Westhaven heading toward Lakeshire, passing through Highmoor',
    'Storm cell moving from Westhaven across Highmoor to Lakeshire',
  ])('reads the three-place route in "%s"', (text) => {
    const result = rolesOf(text, PLACES);
    expect(result.map((item) => [item.normalizedPhrase, item.role])).toEqual(
      expect.arrayContaining([
        ['westhaven', LocationMentionRole.ORIGIN],
        ['highmoor', LocationMentionRole.VIA],
        ['lakeshire', LocationMentionRole.TARGET],
      ]),
    );
  });
});

describe('assignLocationMentionRoles for "across"', () => {
  it.each([
    ['Storms across Northfield', ['northfield']],
    ['Power outage across Midtown', ['midtown']],
    ['Heavy rain across Northfield and Eastmarch', ['northfield', 'eastmarch']],
    ['Wildfire spreading across Highmoor', ['highmoor']],
    ['Storm heading to Lakeshire across Highmoor', ['lakeshire', 'highmoor']],
  ])('names the affected area (TARGET) in "%s"', (text, places) => {
    const result = rolesOf(text, places);
    expect(result.map((item) => item.role)).toEqual(
      places.map(() => LocationMentionRole.TARGET),
    );
  });

  it.each([
    'Storm moving from Westhaven across Highmoor to Lakeshire',
    'Storm moving across Highmoor from Westhaven toward Lakeshire',
    'Storm toward Lakeshire from Westhaven across Highmoor',
  ])('is the crossed stretch (VIA) inside a from/to route: "%s"', (text) => {
    const result = rolesOf(text, ['westhaven', 'highmoor', 'lakeshire']);
    expect(roleOf(result, 'highmoor')).toMatchObject({
      role: LocationMentionRole.VIA,
      roleSource: LocationMentionRoleSource.PATH,
    });
    expect(roleOf(result, 'westhaven')?.role).toBe(LocationMentionRole.ORIGIN);
    expect(roleOf(result, 'lakeshire')?.role).toBe(LocationMentionRole.TARGET);
  });
});

describe('isCompassDirectionPhrase', () => {
  it('knows the compass words of the dictionary only', () => {
    expect(isCompassDirectionPhrase('north')).toBe(true);
    expect(isCompassDirectionPhrase('southwest')).toBe(true);
    expect(isCompassDirectionPhrase('north bank')).toBe(false);
    expect(isCompassDirectionPhrase('riverton')).toBe(false);
  });
});
