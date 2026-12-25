import { SeedOrigin } from '../../common/enums';
import { loadLocationAliasSeeds } from '../../database/seed/location-alias-seed.loader';
import { parseRegionGeoSeed } from '../../database/seed/parsers/region-geo.parser';
import { loadRegionSeedFeatures } from '../../database/seed/region-geo-seed.loader';
import { LocationAlias } from '../entities/location-alias.entity';
import { Region } from '../entities/region.entity';
import {
  buildLocationAliasIndex,
  type LocationAliasIndexSnapshot,
} from '../location-alias-index';
import type { LocationAliasIndexService } from '../location-alias-index.service';

const FIXTURE_TIME = new Date('2026-01-01T00:00:00.000Z');

/**
 * The location index exactly as the seed directory builds it, with region
 * codes as region ids (so specs can assert `RIVERTON`, `LAKESHIRE_HARBOUR`),
 * or with the stored ids `idOf` maps a code to (database-backed specs).
 */
export function seededLocationAliasIndex(
  idOf: (code: string) => string = (code) => code,
): LocationAliasIndexSnapshot {
  const optionalId = (code: string | null): string | null =>
    code == null ? null : idOf(code);
  const features = loadRegionSeedFeatures();
  if (!features) {
    throw new Error('Region seed file not found in the seed directory');
  }
  const parsed = parseRegionGeoSeed(features);
  const regions = parsed.regions.map((seed) =>
    Object.assign(new Region(), {
      id: idOf(seed.code),
      name: seed.name,
      type: seed.type,
      parentId: optionalId(seed.parentCode),
      threatCoverageParentId: optionalId(seed.coverageParentCode),
      code: seed.code,
      officialRegionCode: seed.officialRegionCode,
      districtName: seed.districtName,
      districtId: optionalId(seed.districtCode),
      centerName: null,
      centerPlaceType: null,
      centerCode: null,
      geometry: seed.geometry,
      center: seed.center,
      createdAt: FIXTURE_TIME,
      updatedAt: FIXTURE_TIME,
    } satisfies Region),
  );
  const aliases = loadLocationAliasSeeds(features).map((seed, index) =>
    Object.assign(new LocationAlias(), {
      id: `alias-${index}`,
      phrase: seed.phrase,
      normalizedPhrase: seed.normalizedPhrase,
      kind: seed.kind,
      regionId: idOf(seed.regionCode),
      scopeStateName: null,
      scopeDistrictName: null,
      scopeSourceId: null,
      settlementPlaceType: seed.settlementPlaceType,
      isCommunityCenter: seed.isCommunityCenter,
      confidence: seed.confidence,
      source: SeedOrigin.SEED,
      createdAt: FIXTURE_TIME,
      lastSeenAt: null,
      updatedAt: FIXTURE_TIME,
    } satisfies Omit<LocationAlias, 'region'>),
  );
  return buildLocationAliasIndex(aliases, regions);
}

/** A LocationAliasIndexService stand-in serving the seeded index. */
export function seededLocationAliasIndexService(
  idOf?: (code: string) => string,
): LocationAliasIndexService {
  const snapshot = seededLocationAliasIndex(idOf);
  return {
    getSnapshot: () => Promise.resolve(snapshot),
    invalidate: () => undefined,
  } as unknown as LocationAliasIndexService;
}
