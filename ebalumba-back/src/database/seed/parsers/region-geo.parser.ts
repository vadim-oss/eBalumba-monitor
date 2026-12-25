import { RegionType } from '../../../common/enums';
import type { GeoJsonGeometry, GeoJsonPoint } from '../../../geo/geojson.types';
import { normalizeRegionName } from '../../../geo/region-name';
import { computeGeometryCenter } from '../region-geometry.util';
import type {
  RegionSeedFeature,
  SettlementKind,
} from '../region-geo-seed.loader';
import { SeedValidationError } from '../seed-validation.error';

/** One area region (country, state, district, community) as stored in `regions`. */
export interface ParsedRegionSeed {
  code: string;
  name: string;
  type: RegionType;
  /**
   * Stored `parent_id`: the country for a state, the state for a district
   * and also for a community (its district goes to `districtCode`).
   */
  parentCode: string | null;
  /** COMMUNITY only: its district. */
  districtCode: string | null;
  /** Normalized district name of a community or district; drives district qualifiers. */
  districtName: string | null;
  coverageParentCode: string | null;
  officialRegionCode: string | null;
  centerName: string | null;
  centerPlaceType: SettlementKind | null;
  centerCode: string | null;
  geometry: GeoJsonGeometry;
  center: GeoJsonPoint;
}

/** A settlement point; it is not a region row, its aliases point at its community. */
export interface ParsedSettlementSeed {
  code: string;
  name: string;
  communityCode: string;
  settlementKind: SettlementKind | null;
  isCenter: boolean;
  point: GeoJsonPoint;
}

export interface RegionGeoSeedParseResult {
  regions: ParsedRegionSeed[];
  settlements: ParsedSettlementSeed[];
  stats: {
    states: number;
    districts: number;
    communities: number;
    settlements: number;
  };
}

/** Allowed administrative parent type per region type. */
const PARENT_TYPE: Record<RegionType, RegionType | null> = {
  [RegionType.COUNTRY]: null,
  [RegionType.STATE]: RegionType.COUNTRY,
  [RegionType.DISTRICT]: RegionType.STATE,
  [RegionType.COMMUNITY]: RegionType.DISTRICT,
  [RegionType.SETTLEMENT]: RegionType.COMMUNITY,
};

/**
 * Turns the seed features into region rows and settlement points, checking
 * the tree on the way: unique codes, one country, every parent present and
 * one level up, coverage parents and centres resolvable.
 */
export function parseRegionGeoSeed(
  features: readonly RegionSeedFeature[],
): RegionGeoSeedParseResult {
  const byCode = indexByCode(features);
  const countries = features.filter((item) => item.type === RegionType.COUNTRY);
  if (countries.length !== 1) {
    throw new SeedValidationError(
      `regions seed must contain exactly one COUNTRY, found ${countries.length}`,
    );
  }
  for (const feature of features) {
    assertParent(feature, byCode);
    assertReference(feature, 'coverageParentCode', byCode);
    assertReference(feature, 'centerCode', byCode, RegionType.SETTLEMENT);
  }

  const regions = features
    .filter((feature) => feature.type !== RegionType.SETTLEMENT)
    .map((feature) => toRegionSeed(feature, byCode));
  const settlements = features
    .filter((feature) => feature.type === RegionType.SETTLEMENT)
    .map(toSettlementSeed);
  const count = (type: RegionType) =>
    regions.filter((region) => region.type === type).length;

  return {
    regions,
    settlements,
    stats: {
      states: count(RegionType.STATE),
      districts: count(RegionType.DISTRICT),
      communities: count(RegionType.COMMUNITY),
      settlements: settlements.length,
    },
  };
}

function indexByCode(
  features: readonly RegionSeedFeature[],
): Map<string, RegionSeedFeature> {
  const byCode = new Map<string, RegionSeedFeature>();
  for (const feature of features) {
    if (byCode.has(feature.code)) {
      throw new SeedValidationError(`duplicate region code ${feature.code}`);
    }
    byCode.set(feature.code, feature);
  }
  return byCode;
}

function assertParent(
  feature: RegionSeedFeature,
  byCode: Map<string, RegionSeedFeature>,
): void {
  const isPoint = feature.geometry.type === 'Point';
  if (isPoint !== (feature.type === RegionType.SETTLEMENT)) {
    throw new SeedValidationError(
      `${feature.code}: settlements are points, areas are polygons`,
    );
  }
  const expected = PARENT_TYPE[feature.type];
  const parent = feature.parentCode ? byCode.get(feature.parentCode) : null;
  if (expected === null) {
    if (feature.parentCode !== null) {
      throw new SeedValidationError(`${feature.code} must not have a parent`);
    }
    return;
  }
  if (!parent || parent.type !== expected) {
    throw new SeedValidationError(
      `${feature.code} (${feature.type}) needs a ${expected} parent, got ${feature.parentCode ?? 'none'}`,
    );
  }
}

function assertReference(
  feature: RegionSeedFeature,
  key: 'coverageParentCode' | 'centerCode',
  byCode: Map<string, RegionSeedFeature>,
  type?: RegionType,
): void {
  const code = feature[key];
  if (code === null) {
    return;
  }
  const target = byCode.get(code);
  if (!target || (type && target.type !== type)) {
    throw new SeedValidationError(`${feature.code}.${key} ${code} is unknown`);
  }
}

function toRegionSeed(
  feature: RegionSeedFeature,
  byCode: Map<string, RegionSeedFeature>,
): ParsedRegionSeed {
  const geometry = areaGeometry(feature);
  const centre = feature.centerCode ? byCode.get(feature.centerCode) : null;
  const isCommunity = feature.type === RegionType.COMMUNITY;
  const district = districtOf(feature, byCode);
  return {
    code: feature.code,
    name: feature.name,
    type: feature.type,
    parentCode: isCommunity
      ? (district?.parentCode ?? null)
      : feature.parentCode,
    districtCode: isCommunity ? (district?.code ?? null) : null,
    districtName: district ? normalizeRegionName(district.name) : null,
    coverageParentCode: feature.coverageParentCode,
    officialRegionCode: feature.officialRegionCode,
    ...centreFields(centre ?? null, geometry),
  };
}

/** The district a community belongs to, or the district itself. */
function districtOf(
  feature: RegionSeedFeature,
  byCode: Map<string, RegionSeedFeature>,
): RegionSeedFeature | null {
  if (feature.type === RegionType.COMMUNITY) {
    const district = feature.parentCode
      ? byCode.get(feature.parentCode)
      : undefined;
    if (!district) {
      throw new SeedValidationError(
        `${feature.code}.parentCode ${feature.parentCode} is unknown`,
      );
    }
    return district;
  }
  return feature.type === RegionType.DISTRICT ? feature : null;
}

function centreFields(
  centre: RegionSeedFeature | null,
  geometry: GeoJsonGeometry,
): Pick<
  ParsedRegionSeed,
  'centerName' | 'centerPlaceType' | 'centerCode' | 'geometry' | 'center'
> {
  return {
    centerName: centre?.name ?? null,
    centerPlaceType: centre?.settlementKind ?? null,
    centerCode: centre?.code ?? null,
    geometry,
    center: centre ? pointGeometry(centre) : computeGeometryCenter(geometry),
  };
}

function toSettlementSeed(feature: RegionSeedFeature): ParsedSettlementSeed {
  return {
    code: feature.code,
    name: feature.name,
    communityCode: communityCodeOf(feature),
    settlementKind: feature.settlementKind,
    isCenter: feature.isCenter === true,
    point: pointGeometry(feature),
  };
}

/** The polygon of an area region (`assertParent` already checked the kind). */
function areaGeometry(feature: RegionSeedFeature): GeoJsonGeometry {
  const { geometry } = feature;
  if (geometry.type === 'Point') {
    throw new SeedValidationError(`${feature.code}: areas are polygons`);
  }
  return geometry;
}

/** The point of a settlement (`assertParent` already checked the kind). */
function pointGeometry(feature: RegionSeedFeature): GeoJsonPoint {
  const { geometry } = feature;
  if (geometry.type !== 'Point') {
    throw new SeedValidationError(`${feature.code}: settlements are points`);
  }
  return geometry;
}

function communityCodeOf(feature: RegionSeedFeature): string {
  if (feature.parentCode === null) {
    throw new SeedValidationError(`${feature.code} needs a COMMUNITY parent`);
  }
  return feature.parentCode;
}
