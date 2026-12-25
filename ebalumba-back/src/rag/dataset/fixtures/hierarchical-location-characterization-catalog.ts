import { AliasKind, SeedOrigin, RegionType } from '../../../common/enums';
import { LocationAlias } from '../../../geo/entities/location-alias.entity';
import { Region } from '../../../geo/entities/region.entity';
import {
  buildLocationAliasIndex,
  type LocationAliasIndexSnapshot,
} from '../../../geo/location-alias-index';

/**
 * A slice of the Arcadia catalogue for the source characterization messages:
 * names, types, administrative parents, district names and codes follow
 * `seeds/regions.geo.json`; ids are synthetic. The slice has only
 * COUNTRY > STATE > COMMUNITY. `Heatherton` is a Highmoor community even when
 * a source writes it under an Eastmarch header, and `arcadia city` is a
 * homonym: the city-state by name and a hamlet of Seabrook (Westhaven) by
 * alias.
 */
export const CHARACTERIZATION_COUNTRY_ARCADIA =
  'characterization-country-arcadia';
export const CHARACTERIZATION_STATE_ARCADIA_CITY =
  'characterization-state-arcadia-city';
export const CHARACTERIZATION_STATE_LAKESHIRE =
  'characterization-state-lakeshire';
export const CHARACTERIZATION_STATE_WESTHAVEN =
  'characterization-state-westhaven';
export const CHARACTERIZATION_STATE_HIGHMOOR =
  'characterization-state-highmoor';
export const CHARACTERIZATION_STATE_EASTMARCH =
  'characterization-state-eastmarch';
export const CHARACTERIZATION_COMMUNITY_SEABROOK =
  'characterization-community-seabrook';
export const CHARACTERIZATION_COMMUNITY_HEATHERTON =
  'characterization-community-heatherton';
export const CHARACTERIZATION_COMMUNITY_ASHFORD =
  'characterization-community-ashford';
export const CHARACTERIZATION_COMMUNITY_OAKRIDGE =
  'characterization-community-oakridge';
export const CHARACTERIZATION_COMMUNITY_THORNBURY =
  'characterization-community-thornbury';
export const CHARACTERIZATION_COMMUNITY_REEDMOOR =
  'characterization-community-reedmoor';

function region(overrides: Partial<Region>): Region {
  return {
    id: 'region',
    name: 'Name',
    type: RegionType.COMMUNITY,
    parentId: null,
    code: null,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

/** Settlement metadata as the seed gives it (place type, community center). */
type SettlementMeta = {
  settlementPlaceType: string;
  isCommunityCenter: boolean;
};

const CITY_CENTER: SettlementMeta = {
  settlementPlaceType: 'city',
  isCommunityCenter: true,
};
const HAMLET: SettlementMeta = {
  settlementPlaceType: 'hamlet',
  isCommunityCenter: false,
};
const VILLAGE: SettlementMeta = {
  settlementPlaceType: 'village',
  isCommunityCenter: false,
};

function alias(
  normalizedPhrase: string,
  regionId: string,
  kind: AliasKind,
  meta?: SettlementMeta,
): LocationAlias {
  return {
    id: `characterization-alias-${normalizedPhrase}-${regionId}`,
    phrase: normalizedPhrase,
    normalizedPhrase,
    kind,
    regionId,
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    settlementPlaceType: meta?.settlementPlaceType ?? null,
    isCommunityCenter: meta?.isCommunityCenter ?? null,
    confidence: 0.98,
    source: SeedOrigin.SEED,
    createdAt: new Date(0),
    lastSeenAt: null,
    updatedAt: new Date(0),
  };
}

function state(id: string, name: string, code: string): Region {
  return region({
    id,
    type: RegionType.STATE,
    name,
    code,
    parentId: CHARACTERIZATION_COUNTRY_ARCADIA,
  });
}

function community(
  id: string,
  name: string,
  parentId: string,
  districtName: string,
  code: string,
): Region {
  return region({ id, name, parentId, districtName, code });
}

export const CHARACTERIZATION_REGIONS: Region[] = [
  region({
    id: CHARACTERIZATION_COUNTRY_ARCADIA,
    type: RegionType.COUNTRY,
    name: 'Arcadia',
    code: 'ARCADIA',
  }),
  {
    ...state(
      CHARACTERIZATION_STATE_ARCADIA_CITY,
      'Arcadia City',
      'ARCADIA_CITY',
    ),
    // Delivery relation only; never an administrative parent.
    threatCoverageParentId: CHARACTERIZATION_STATE_LAKESHIRE,
  },
  state(CHARACTERIZATION_STATE_LAKESHIRE, 'Lakeshire', 'LAKESHIRE'),
  state(CHARACTERIZATION_STATE_WESTHAVEN, 'Westhaven', 'WESTHAVEN'),
  state(CHARACTERIZATION_STATE_HIGHMOOR, 'Highmoor', 'HIGHMOOR'),
  state(CHARACTERIZATION_STATE_EASTMARCH, 'Eastmarch', 'EASTMARCH'),
  community(
    CHARACTERIZATION_COMMUNITY_SEABROOK,
    'Seabrook',
    CHARACTERIZATION_STATE_WESTHAVEN,
    'havenford district',
    'SEABROOK',
  ),
  community(
    CHARACTERIZATION_COMMUNITY_HEATHERTON,
    'Heatherton',
    CHARACTERIZATION_STATE_HIGHMOOR,
    'heatherton district',
    'HEATHERTON',
  ),
  community(
    CHARACTERIZATION_COMMUNITY_ASHFORD,
    'Ashford',
    CHARACTERIZATION_STATE_EASTMARCH,
    'ashford district',
    'ASHFORD',
  ),
  community(
    CHARACTERIZATION_COMMUNITY_OAKRIDGE,
    'Oakridge',
    CHARACTERIZATION_STATE_EASTMARCH,
    'marchfield district',
    'OAKRIDGE',
  ),
  community(
    CHARACTERIZATION_COMMUNITY_THORNBURY,
    'Thornbury',
    CHARACTERIZATION_STATE_EASTMARCH,
    'ashford district',
    'THORNBURY',
  ),
  community(
    CHARACTERIZATION_COMMUNITY_REEDMOOR,
    'Reedmoor',
    CHARACTERIZATION_STATE_LAKESHIRE,
    'harbour district',
    'REEDMOOR',
  ),
];

export const CHARACTERIZATION_ALIASES: LocationAlias[] = [
  alias(
    'arcadia city',
    CHARACTERIZATION_COMMUNITY_SEABROOK,
    AliasKind.SETTLEMENT,
    HAMLET,
  ),
  alias('the lakes', CHARACTERIZATION_STATE_LAKESHIRE, AliasKind.NICKNAME),
  alias('the marches', CHARACTERIZATION_STATE_EASTMARCH, AliasKind.NICKNAME),
  alias('the moors', CHARACTERIZATION_STATE_HIGHMOOR, AliasKind.NICKNAME),
  alias(
    'heatherton',
    CHARACTERIZATION_COMMUNITY_HEATHERTON,
    AliasKind.SETTLEMENT,
    CITY_CENTER,
  ),
  alias(
    'ashford',
    CHARACTERIZATION_COMMUNITY_ASHFORD,
    AliasKind.SETTLEMENT,
    CITY_CENTER,
  ),
  alias(
    'oakridge',
    CHARACTERIZATION_COMMUNITY_OAKRIDGE,
    AliasKind.SETTLEMENT,
    CITY_CENTER,
  ),
  alias(
    'thornbury',
    CHARACTERIZATION_COMMUNITY_THORNBURY,
    AliasKind.SETTLEMENT,
    CITY_CENTER,
  ),
  alias(
    'brookhurst',
    CHARACTERIZATION_COMMUNITY_REEDMOOR,
    AliasKind.SETTLEMENT,
    VILLAGE,
  ),
];

export function characterizationAliasSnapshot(): LocationAliasIndexSnapshot {
  return buildLocationAliasIndex(
    CHARACTERIZATION_ALIASES,
    CHARACTERIZATION_REGIONS,
  );
}

/** Three source messages that exercise headers, groups and the homonym. */
export const CHARACTERIZATION_MESSAGES = {
  arcadiaCityRiverside: 'Arcadia City:\n⛈️ thunderstorms by Riverside',
  eastmarchStormLine:
    'Storm line across the Marches:\n\nHeatherton hail and gusts to 90 km/h;\nAshford heavy rain and gusts.\nOakridge heavy rain.\nThornbury hail, flash flooding on low roads.',
  lakeshireWillowbank:
    'The Lakes:\n⛈️ storm cell moving in the direction of Brookhurst, then Arcadia City.',
} as const;
