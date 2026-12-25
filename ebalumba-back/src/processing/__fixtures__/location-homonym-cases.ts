/**
 * Location texts over the seeded Arcadia catalogue (`seeds/regions.geo.json`,
 * `seeds/location-aliases.json`). Region ids in the seeded test index are the
 * region codes, so expectations name codes directly.
 *
 * The catalogue has deliberate homonyms: `Riverton` is a town and community
 * centre in Northfield and a plain village in Southport (community
 * `SOUTHDOWN`); `Millbrook` is a plain village in three states (communities
 * `GREYWATER`, `WESTMOOR`, `CAIRNHILL`); `Oakridge` is a city in Eastmarch
 * while `Oakridge District` is a district of Westhaven.
 */

export type LocationExpectation =
  | { phrase: string; code: string }
  | { phrase: string; ambiguous: true }
  | { phrase: string; none: true }
  | { phrase: string; notCode: string };

export interface LocationHomonymCase {
  scenario: string;
  text: string;
  /** Default region of the source that published the text. */
  defaultRegionId?: string;
  expect: LocationExpectation[];
}

export const LOCATION_HOMONYM_CASES: LocationHomonymCase[] = [
  {
    scenario: 'top-tier win: the town centre beats the village',
    text: 'Tornado spotted near Riverton, take shelter',
    expect: [{ phrase: 'riverton', code: 'RIVERTON' }],
  },
  {
    scenario: 'top-tier win: the city beats the district of the same name',
    text: 'Flash flood in Oakridge',
    expect: [
      { phrase: 'oakridge', code: 'OAKRIDGE' },
      { phrase: 'oakridge', notCode: 'WESTHAVEN_OAKRIDGE_DISTRICT' },
    ],
  },
  {
    scenario: 'a district name wins over the city inside it',
    text: 'Flash flood in Oakridge District',
    expect: [
      { phrase: 'oakridge district', code: 'WESTHAVEN_OAKRIDGE_DISTRICT' },
      { phrase: 'oakridge', none: true },
    ],
  },
  {
    scenario: 'top-tier tie: three Millbrook villages stay ambiguous',
    text: 'Hail over Millbrook',
    expect: [{ phrase: 'millbrook', ambiguous: true }],
  },
  {
    scenario: 'bracket qualifier narrows a tie to one state',
    text: 'Hail over Millbrook (Highmoor state)',
    expect: [
      { phrase: 'millbrook', code: 'CAIRNHILL' },
      { phrase: 'highmoor', code: 'HIGHMOOR' },
    ],
  },
  {
    scenario: 'bracket qualifier picks the village over the town',
    text: 'Flooding in Riverton (Southport state)',
    expect: [
      { phrase: 'riverton', code: 'SOUTHDOWN' },
      { phrase: 'riverton', notCode: 'RIVERTON' },
    ],
  },
  {
    scenario: 'state header narrows a tie',
    text: 'Westhaven:\nhail over Millbrook',
    expect: [
      { phrase: 'westhaven', code: 'WESTHAVEN' },
      { phrase: 'millbrook', code: 'WESTMOOR' },
    ],
  },
  {
    scenario: 'state header narrows a homonym to the village',
    text: 'Southport:\nriver flood warning near Riverton',
    expect: [{ phrase: 'riverton', code: 'SOUTHDOWN' }],
  },
  {
    scenario: 'default source region narrows a tie',
    text: 'Hail over Millbrook',
    defaultRegionId: 'EASTMARCH',
    expect: [{ phrase: 'millbrook', code: 'GREYWATER' }],
  },
  {
    scenario: 'a place named in the text beats the default source region',
    text: 'Hail over Millbrook (Westhaven state)',
    defaultRegionId: 'EASTMARCH',
    expect: [{ phrase: 'millbrook', code: 'WESTMOOR' }],
  },
  {
    scenario: 'hyphenated route names both states',
    text: 'Storm cell on the Westhaven-Lakeshire route',
    expect: [
      { phrase: 'westhaven', code: 'WESTHAVEN' },
      { phrase: 'lakeshire', code: 'LAKESHIRE' },
    ],
  },
  {
    scenario: 'unknown hyphenated word gives no place for its first part',
    text: 'Hail near Riverton-on-Sea',
    expect: [{ phrase: 'riverton', none: true }],
  },
  {
    scenario: 'nicknames resolve to their states',
    text: 'Storm cell over the Lakes moving toward the Capital',
    expect: [
      { phrase: 'the lakes', code: 'LAKESHIRE' },
      { phrase: 'the capital', code: 'ARCADIA_CITY' },
    ],
  },
  {
    scenario: 'a city-state locality resolves inside the city-state',
    text: 'Hail over Ivybridge (Arcadia City)',
    expect: [
      { phrase: 'ivybridge', code: 'MIDTOWN' },
      { phrase: 'arcadia city', code: 'ARCADIA_CITY' },
    ],
  },
  {
    scenario: 'a compass direction is not a place',
    text: 'Hail moving south-west toward Frostvale',
    expect: [
      { phrase: 'frostvale', code: 'FROSTVALE' },
      { phrase: 'south-west', none: true },
    ],
  },
  {
    scenario: 'a slash list names every place',
    text: 'High winds over Pinecrest/Elkhorn',
    expect: [
      { phrase: 'pinecrest', code: 'PINECREST' },
      { phrase: 'elkhorn', code: 'ELKHORN' },
    ],
  },
];
