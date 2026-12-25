import { AliasKind, SeedOrigin, RegionType } from '../common/enums';
import { normalizeMessageText } from '../processing/nodes/normalize-message.node';
import { LocationAlias } from './entities/location-alias.entity';
import { Region } from './entities/region.entity';
import { dropCoveredLocationMatches } from './drop-covered-location-matches';
import {
  buildLocationAliasIndex,
  disambiguateLocationAliases,
  matchLocationAliases,
} from './location-alias-index';

function region(
  id: string,
  type: RegionType,
  parentId: string | null,
  name: string,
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
  };
}

function alias(
  phrase: string,
  regionId: string,
  overrides: Partial<LocationAlias> = {},
): LocationAlias {
  return {
    id: `${phrase}-${regionId}`,
    phrase,
    normalizedPhrase: phrase,
    kind: AliasKind.COLLOQUIAL,
    regionId,
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    confidence: 0.95,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

// Sync stores the scope normalized: `Arcadia City` -> `arcadia city`.
const CITY_SCOPE = { scopeStateName: 'arcadia city' };

const INDEX = buildLocationAliasIndex(
  [
    alias('harbourside', 'arcadia-city', CITY_SCOPE),
    alias('harbourside', 'bayside', {
      kind: AliasKind.SETTLEMENT,
      settlementPlaceType: 'village',
      isCommunityCenter: true,
    }),
    alias('canal row', 'arcadia-city'),
    alias('the lakes', 'lakeshire'),
  ],
  [
    region('arcadia', RegionType.COUNTRY, null, 'Arcadia'),
    region('arcadia-city', RegionType.STATE, 'arcadia', 'Arcadia City'),
    region('lakeshire', RegionType.STATE, 'arcadia', 'Lakeshire'),
    region('southport', RegionType.STATE, 'arcadia', 'Southport'),
    region('bayside', RegionType.COMMUNITY, 'southport', 'Bayside'),
  ],
);

function placeOf(text: string, phrase: string): string | null {
  const haystack = normalizeMessageText(text).normalizedText;
  const { resolved, ambiguous } = disambiguateLocationAliases({
    matches: dropCoveredLocationMatches(
      haystack,
      matchLocationAliases(INDEX, haystack),
    ),
    normalizedText: haystack,
    defaultStateId: null,
    sourceId: null,
  });
  if (ambiguous.some((hit) => hit.normalizedPhrase === phrase)) {
    return 'AMBIGUOUS';
  }
  return (
    resolved.find((hit) => hit.normalizedPhrase === phrase)?.region.id ?? null
  );
}

describe('city-state locality aliases scoped to the city', () => {
  it('keeps the namesake village without a mention of the city', () => {
    expect(placeOf('Hail over Harbourside', 'harbourside')).toBe('bayside');
  });

  it('takes the scoped locality when the message names the city-state', () => {
    expect(placeOf('Arcadia City: hail over Harbourside', 'harbourside')).toBe(
      'arcadia-city',
    );
  });

  it('does not take the surrounding state for the city', () => {
    // The city scope stays off; the header rules out the Southport village too.
    expect(placeOf('The Lakes:\nHail Harbourside', 'harbourside')).toBeNull();
  });

  it('takes an unscoped locality as the city anywhere', () => {
    expect(placeOf('🌩 Canal Row!', 'canal row')).toBe('arcadia-city');
  });
});
