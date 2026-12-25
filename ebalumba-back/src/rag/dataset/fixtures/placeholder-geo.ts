import { RegionType } from '../../../common/enums';
import type { AdministrativeChain } from '../../../geo/administrative-chain';
import type {
  GeoAncestor,
  PlaceholderGeo,
} from '../../hierarchical-placeholders';

/** Test country root of hand-built geo; not a real catalogue id. */
export const TEST_GEO_COUNTRY = 'test-geo-country';

/**
 * Consistent proven geo from typed ancestry (root first): `ancestorIds` and
 * `stateAncestorId` are derived exactly as the administrative chain does.
 */
export function geoOf(
  regionId: string,
  regionType: RegionType,
  ancestors: readonly GeoAncestor[],
): PlaceholderGeo {
  const state =
    regionType === RegionType.STATE
      ? regionId
      : (ancestors.find((item) => item.type === RegionType.STATE)?.id ?? null);
  return {
    regionType,
    ancestors: ancestors.map((item) => ({ ...item })),
    ancestorIds: ancestors.map((item) => item.id),
    stateAncestorId: state,
  };
}

/** Proven geo of a STATE under the test country. */
export function stateGeo(stateId: string): PlaceholderGeo {
  return geoOf(stateId, RegionType.STATE, [
    { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
  ]);
}

/** Proven geo of a region right under `stateId` (default COMMUNITY). */
export function inStateGeo(
  stateId: string,
  regionType: RegionType = RegionType.COMMUNITY,
): PlaceholderGeo {
  return geoOf(`in-${stateId}`, regionType, [
    { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
    { id: stateId, type: RegionType.STATE },
  ]);
}

/** The administrative chain a live alias-index hit carries for `geo`. */
export function chainOfGeo(
  regionId: string,
  geo: PlaceholderGeo,
): AdministrativeChain {
  return {
    ok: true,
    regionId,
    regionType: geo.regionType,
    ancestors: geo.ancestors.map((item) => ({ ...item })),
    ancestorIds: [...geo.ancestorIds],
    stateAncestorId: geo.stateAncestorId,
  };
}

/** Persisted snapshot form (`regionGeo`) of one region. */
export function regionGeoRecord(
  regionId: string,
  geo: PlaceholderGeo,
): Record<string, PlaceholderGeo> {
  return {
    [regionId]: {
      ...geo,
      ancestors: geo.ancestors.map((item) => ({ ...item })),
      ancestorIds: [...geo.ancestorIds],
    },
  };
}
