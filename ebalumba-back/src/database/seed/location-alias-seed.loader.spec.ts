import { AliasKind } from '../../common/enums';
import {
  loadLocationAliasSeeds,
  parseLocationAliasSeedRows,
} from './location-alias-seed.loader';
import { loadRegionSeedFeatures } from './region-geo-seed.loader';
import { SeedValidationError } from './seed-validation.error';

describe('location alias seeds', () => {
  const features = loadRegionSeedFeatures()!;
  const seeds = loadLocationAliasSeeds(features);
  const named = (phrase: string) =>
    seeds.filter((seed) => seed.normalizedPhrase === phrase);

  it('points settlement names at their community with kind and centre flag', () => {
    expect(named('riverton')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          regionCode: 'RIVERTON',
          kind: AliasKind.SETTLEMENT,
          settlementPlaceType: 'town',
          isCommunityCenter: true,
        }),
        expect.objectContaining({
          regionCode: 'SOUTHDOWN',
          kind: AliasKind.SETTLEMENT,
          settlementPlaceType: 'village',
          isCommunityCenter: false,
        }),
      ]),
    );
  });

  it('keeps the centre settlement over the namesake community name', () => {
    expect(named('riverton')).toHaveLength(2);
    expect(named('lakeshire harbour')).toEqual([
      expect.objectContaining({
        regionCode: 'LAKESHIRE_HARBOUR',
        kind: AliasKind.SETTLEMENT,
        isCommunityCenter: true,
      }),
    ]);
  });

  it('keeps area names and alternative forms on the area itself', () => {
    expect(named('the lakes')).toEqual([
      expect.objectContaining({
        regionCode: 'LAKESHIRE',
        kind: AliasKind.NICKNAME,
        settlementPlaceType: null,
        isCommunityCenter: null,
      }),
    ]);
    expect(named('lakeshire')).toEqual([
      expect.objectContaining({
        regionCode: 'LAKESHIRE',
        kind: AliasKind.NAME,
      }),
    ]);
  });

  it('gives the three Millbrook villages to three different communities', () => {
    expect(
      named('millbrook')
        .map((seed) => seed.regionCode)
        .sort(),
    ).toEqual(['CAIRNHILL', 'GREYWATER', 'WESTMOOR']);
  });

  it('rejects a row with an unknown kind or region', () => {
    expect(() =>
      parseLocationAliasSeedRows([
        {
          phrase: 'the Bay',
          regionCode: 'LAKESHIRE',
          kind: 'SLANG',
          confidence: 0.9,
        },
      ]),
    ).toThrow(SeedValidationError);
    expect(() =>
      loadLocationAliasSeeds(
        features.filter((item) => item.code !== 'LAKESHIRE'),
      ),
    ).toThrow(SeedValidationError);
  });
});
