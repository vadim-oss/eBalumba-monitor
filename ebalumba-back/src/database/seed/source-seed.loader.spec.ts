import { SourceType } from '../../common/enums';
import {
  isOfficialSourceSeed,
  loadSourceSeeds,
  parseSourceSeeds,
} from './source-seed.loader';
import { SeedValidationError } from './seed-validation.error';

describe('parseSourceSeeds', () => {
  it('reads a sources.json row and fills the optional fields', () => {
    expect(
      parseSourceSeeds([
        {
          externalId: 'harbour-neighbours',
          name: 'Harbour Neighbours',
          type: 'HTTP_API',
          kind: 'COMMUNITY',
          trustWeight: 0.4,
          defaultRegionCode: 'LAKESHIRE_HARBOUR',
        },
      ]),
    ).toEqual([
      {
        externalId: 'harbour-neighbours',
        name: 'Harbour Neighbours',
        type: SourceType.HTTP_API,
        kind: 'COMMUNITY',
        trustWeight: 0.4,
        defaultRegionCode: 'LAKESHIRE_HARBOUR',
        enabled: true,
        signatures: [],
      },
    ]);
  });

  it.each([
    ['an unknown source type', { type: 'CARRIER_PIGEON' }],
    ['an unknown kind', { kind: 'PARTNER' }],
    ['a trust weight above 1', { trustWeight: 1.5 }],
    ['an unknown field', { isOfficial: true }],
  ])('rejects %s', (_name, patch) => {
    expect(() =>
      parseSourceSeeds([
        {
          externalId: 'northfield-watch',
          name: 'Northfield Watch',
          type: 'HTTP_API',
          kind: 'COMMUNITY',
          trustWeight: 0.6,
          ...patch,
        },
      ]),
    ).toThrow(SeedValidationError);
  });

  it('marks only OFFICIAL sources as official', () => {
    expect(isOfficialSourceSeed({ kind: 'OFFICIAL' })).toBe(true);
    expect(isOfficialSourceSeed({ kind: 'COMMUNITY' })).toBe(false);
  });

  it('loads the four seeded sources', () => {
    expect(loadSourceSeeds().map((seed) => seed.externalId)).toEqual([
      'arcadia-emergency-wire',
      'northfield-watch',
      'lakeshire-spotters',
      'harbour-neighbours',
    ]);
  });
});
