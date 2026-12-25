import { AliasKind, SeedOrigin, RegionType } from '../common/enums';
import { locationFromHit } from '../processing/claims/location-from-hit';
import { lookupMentionsFromSnapshot } from '../processing/testing/lookup-mentions-from-snapshot';
import { LocationAlias } from './entities/location-alias.entity';
import { Region } from './entities/region.entity';
import { buildLocationAliasIndex } from './location-alias-index';

function region(
  id: string,
  type: RegionType,
  parentId: string | null,
  name: string,
  overrides: Partial<Region> = {},
): Region {
  return {
    id,
    name,
    type,
    parentId,
    code: id,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function alias(
  phrase: string,
  regionId: string,
  kind: AliasKind,
): LocationAlias {
  return {
    id: `${phrase}-${regionId}`,
    phrase,
    normalizedPhrase: phrase,
    kind,
    regionId,
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    settlementPlaceType: kind === AliasKind.SETTLEMENT ? 'town' : null,
    isCommunityCenter: kind === AliasKind.SETTLEMENT ? true : null,
    confidence: 0.96,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
  };
}

// Communities stay under the state; the district is a sibling region they link to.
const SNAPSHOT = buildLocationAliasIndex(
  [
    alias('highcrag', 'community-highcrag', AliasKind.SETTLEMENT),
    alias('highcrag dist.', 'district-highcrag', AliasKind.COLLOQUIAL),
    alias('highmoor state', 'highmoor', AliasKind.COLLOQUIAL),
  ],
  [
    region('arcadia', RegionType.COUNTRY, null, 'Arcadia'),
    region('highmoor', RegionType.STATE, 'arcadia', 'Highmoor'),
    region(
      'district-highcrag',
      RegionType.DISTRICT,
      'highmoor',
      'Highcrag District',
    ),
    region(
      'community-highcrag',
      RegionType.COMMUNITY,
      'highmoor',
      'Highcrag Community',
      { districtId: 'district-highcrag' },
    ),
  ],
);

function mentions(text: string) {
  return lookupMentionsFromSnapshot({
    snapshot: SNAPSHOT,
    text,
    sourceId: 'source',
    defaultRegionId: null,
  }).map((mention) => ({
    phrase: mention.normalizedPhrase,
    region: mention.resolvedHit?.region.id ?? null,
    location: mention.resolvedHit ? locationFromHit(mention.resolvedHit) : null,
  }));
}

describe('districts (stage 1)', () => {
  it('resolves "Highcrag District (Highmoor state)" to the district, located in its state', () => {
    expect(mentions('🟡 Highcrag District (Highmoor state)')).toEqual([
      {
        phrase: 'highcrag district',
        region: 'district-highcrag',
        location: {
          countryId: 'arcadia',
          stateId: 'highmoor',
          communityId: null,
          settlementId: null,
        },
      },
      {
        phrase: 'highmoor state',
        region: 'highmoor',
        location: expect.objectContaining({ stateId: 'highmoor' }) as unknown,
      },
    ]);
  });

  it('resolves a colloquial alias of the district', () => {
    expect(mentions('Hail warning in Highcrag dist.')).toEqual([
      expect.objectContaining({
        phrase: 'highcrag dist.',
        region: 'district-highcrag',
      }),
    ]);
  });

  it('keeps the community for the town without "district"', () => {
    expect(mentions('Tornado heading toward Highcrag')).toEqual([
      expect.objectContaining({
        phrase: 'highcrag',
        region: 'community-highcrag',
        location: expect.objectContaining({
          stateId: 'highmoor',
          communityId: 'community-highcrag',
        }) as unknown,
      }),
    ]);
  });
});
