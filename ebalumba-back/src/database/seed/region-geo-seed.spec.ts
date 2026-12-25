import { RegionType } from '../../common/enums';
import { parseRegionGeoSeed } from './parsers/region-geo.parser';
import {
  loadRegionSeedFeatures,
  parseRegionSeedFeatures,
  RegionSeedFeature,
} from './region-geo-seed.loader';
import { SeedValidationError } from './seed-validation.error';

const SQUARE = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-26, 44],
      [-24, 44],
      [-24, 46],
      [-26, 46],
      [-26, 44],
    ],
  ],
};

function feature(
  overrides: Partial<RegionSeedFeature> &
    Pick<RegionSeedFeature, 'code' | 'type'>,
): RegionSeedFeature {
  return {
    name: overrides.code,
    parentCode: null,
    isCenter: null,
    settlementKind: null,
    coverageParentCode: null,
    officialRegionCode: overrides.code,
    centerCode: null,
    geometry: SQUARE,
    ...overrides,
  };
}

function settlement(
  code: string,
  parentCode: string,
  overrides: Partial<RegionSeedFeature> = {},
): RegionSeedFeature {
  return feature({
    code,
    type: RegionType.SETTLEMENT,
    parentCode,
    isCenter: false,
    settlementKind: 'village',
    officialRegionCode: null,
    geometry: { type: 'Point', coordinates: [-25, 45] },
    ...overrides,
  });
}

const MINI_WORLD: RegionSeedFeature[] = [
  feature({ code: 'ARCADIA', type: RegionType.COUNTRY, name: 'Arcadia' }),
  feature({ code: 'LAKESHIRE', type: RegionType.STATE, parentCode: 'ARCADIA' }),
  feature({
    code: 'ARCADIA_CITY',
    type: RegionType.STATE,
    parentCode: 'ARCADIA',
    coverageParentCode: 'LAKESHIRE',
  }),
  feature({
    code: 'LAKESHIRE_HARBOUR_DISTRICT',
    type: RegionType.DISTRICT,
    name: 'Harbour District',
    parentCode: 'LAKESHIRE',
  }),
  feature({
    code: 'LAKESHIRE_HARBOUR',
    type: RegionType.COMMUNITY,
    name: 'Lakeshire Harbour',
    parentCode: 'LAKESHIRE_HARBOUR_DISTRICT',
    centerCode: 'LAKESHIRE_HARBOUR_CENTRE',
  }),
  settlement('LAKESHIRE_HARBOUR_CENTRE', 'LAKESHIRE_HARBOUR', {
    name: 'Lakeshire Harbour',
    isCenter: true,
    settlementKind: 'city',
    geometry: { type: 'Point', coordinates: [-24.5, 45.5] },
  }),
  settlement('LAKESHIRE_HARBOUR_SALTMARSH', 'LAKESHIRE_HARBOUR', {
    name: 'Saltmarsh',
  }),
];

describe('parseRegionGeoSeed', () => {
  it('stores communities under their state and links them to their district', () => {
    const parsed = parseRegionGeoSeed(MINI_WORLD);
    const community = parsed.regions.find(
      (region) => region.code === 'LAKESHIRE_HARBOUR',
    );

    expect(community).toMatchObject({
      type: RegionType.COMMUNITY,
      parentCode: 'LAKESHIRE',
      districtCode: 'LAKESHIRE_HARBOUR_DISTRICT',
      districtName: 'harbour district',
      officialRegionCode: 'LAKESHIRE_HARBOUR',
      centerName: 'Lakeshire Harbour',
      centerPlaceType: 'city',
      centerCode: 'LAKESHIRE_HARBOUR_CENTRE',
      center: { type: 'Point', coordinates: [-24.5, 45.5] },
    });
    expect(parsed.stats).toEqual({
      states: 2,
      districts: 1,
      communities: 1,
      settlements: 2,
    });
  });

  it('keeps settlements out of the region rows and attaches them to their community', () => {
    const parsed = parseRegionGeoSeed(MINI_WORLD);

    expect(parsed.regions.map((region) => region.type)).not.toContain(
      RegionType.SETTLEMENT,
    );
    expect(parsed.settlements).toEqual([
      expect.objectContaining({
        code: 'LAKESHIRE_HARBOUR_CENTRE',
        communityCode: 'LAKESHIRE_HARBOUR',
        isCenter: true,
        settlementKind: 'city',
      }),
      expect.objectContaining({
        code: 'LAKESHIRE_HARBOUR_SALTMARSH',
        isCenter: false,
        settlementKind: 'village',
      }),
    ]);
  });

  it('carries the coverage parent and falls back to the bounding-box centre', () => {
    const parsed = parseRegionGeoSeed(MINI_WORLD);
    const city = parsed.regions.find(
      (region) => region.code === 'ARCADIA_CITY',
    );

    expect(city).toMatchObject({
      parentCode: 'ARCADIA',
      coverageParentCode: 'LAKESHIRE',
      center: { type: 'Point', coordinates: [-25, 45] },
    });
  });

  it.each([
    [
      'a duplicate code',
      [
        ...MINI_WORLD,
        feature({
          code: 'LAKESHIRE',
          type: RegionType.STATE,
          parentCode: 'ARCADIA',
        }),
      ],
    ],
    [
      'a parent one level too high',
      [
        ...MINI_WORLD,
        feature({
          code: 'MIDTOWN',
          type: RegionType.COMMUNITY,
          parentCode: 'LAKESHIRE',
        }),
      ],
    ],
    [
      'an unknown coverage parent',
      [
        ...MINI_WORLD,
        feature({
          code: 'HIGHMOOR',
          type: RegionType.STATE,
          parentCode: 'ARCADIA',
          coverageParentCode: 'NOWHERE',
        }),
      ],
    ],
    [
      'a settlement drawn as a polygon',
      [
        ...MINI_WORLD,
        settlement('LAKESHIRE_HARBOUR_REEDS', 'LAKESHIRE_HARBOUR', {
          geometry: SQUARE,
        }),
      ],
    ],
    [
      'a second country',
      [...MINI_WORLD, feature({ code: 'ELSEWHERE', type: RegionType.COUNTRY })],
    ],
  ])('rejects %s', (_name, features) => {
    expect(() => parseRegionGeoSeed(features)).toThrow(SeedValidationError);
  });
});

describe('parseRegionSeedFeatures', () => {
  it('rejects a feature without the required properties', () => {
    expect(() =>
      parseRegionSeedFeatures({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { code: 'ARCADIA' },
            geometry: SQUARE,
          },
        ],
      }),
    ).toThrow(SeedValidationError);
  });
});

describe('regions.geo.json', () => {
  const features = loadRegionSeedFeatures();

  it('parses into the Arcadia tree', () => {
    expect(features).not.toBeNull();
    const parsed = parseRegionGeoSeed(features!);

    expect(parsed.stats).toEqual({
      states: 7,
      districts: 21,
      communities: 63,
      settlements: 135,
    });
    expect(
      parsed.regions.filter((region) => region.coverageParentCode !== null),
    ).toEqual([
      expect.objectContaining({
        code: 'ARCADIA_CITY',
        coverageParentCode: 'LAKESHIRE',
      }),
    ]);
  });

  it('keeps the Riverton homonyms apart: a town centre and a village', () => {
    const parsed = parseRegionGeoSeed(features!);
    const rivertons = parsed.settlements
      .filter((item) => item.name === 'Riverton')
      .map((item) => [item.communityCode, item.settlementKind, item.isCenter]);

    expect(rivertons.sort()).toEqual([
      ['RIVERTON', 'town', true],
      ['SOUTHDOWN', 'village', false],
    ]);
  });
});
