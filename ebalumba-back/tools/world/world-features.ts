import type { Position, Ring } from './geometry';
import type { SettlementKind } from './world-spec';

export type RegionType =
  'COUNTRY' | 'STATE' | 'DISTRICT' | 'COMMUNITY' | 'SETTLEMENT';

export interface RegionProperties {
  code: string;
  name: string;
  type: RegionType;
  parentCode: string | null;
  /** SETTLEMENT only: true for the community centre. */
  isCenter: boolean | null;
  /** SETTLEMENT only. */
  settlementKind: SettlementKind | null;
  /** Only ARCADIA_CITY -> LAKESHIRE. */
  coverageParentCode: string | null;
  /** Equal to `code` for every area region; null for settlements. */
  officialRegionCode: string | null;
  /** Area regions: code of the settlement that is their centre. */
  centerCode: string | null;
}

export interface PolygonGeometry {
  type: 'Polygon';
  coordinates: Position[][];
}

export interface PointGeometry {
  type: 'Point';
  coordinates: Position;
}

export interface RegionFeature {
  type: 'Feature';
  properties: RegionProperties;
  geometry: PolygonGeometry | PointGeometry;
}

/** `[name, lon, lat, level]`: 0 capital, 1 state centre, 2 district centre. */
export type PlaceLabel = readonly [string, number, number, number];

export interface GeneratedWorld {
  regions: RegionFeature[];
  outline: Ring;
  labels: PlaceLabel[];
}
