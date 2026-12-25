import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isDeepStrictEqual } from 'node:util';
import { In, Repository } from 'typeorm';
import { RegionType } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';
import type {
  ParsedRegionSeed,
  RegionGeoSeedParseResult,
} from './parsers/region-geo.parser';

const WRITE_BATCH_SIZE = 200;

/** Parents are written before children so their ids are known. */
const WRITE_ORDER: readonly RegionType[] = [
  RegionType.COUNTRY,
  RegionType.STATE,
  RegionType.DISTRICT,
  RegionType.COMMUNITY,
];

export interface RegionSeedWriteStats {
  inserted: number;
  updated: number;
  unchanged: number;
}

type RegionPatch = Pick<
  Region,
  | 'name'
  | 'type'
  | 'code'
  | 'parentId'
  | 'districtId'
  | 'threatCoverageParentId'
  | 'officialRegionCode'
  | 'districtName'
  | 'centerName'
  | 'centerPlaceType'
  | 'centerCode'
  | 'geometry'
  | 'center'
>;

/**
 * Upserts the seeded area regions by `code`, level by level. Idempotent: a
 * second run with the same seed changes nothing. Regions absent from the seed
 * are left alone, so signals and events that reference them stay valid.
 */
@Injectable()
export class RegionGeoSeedWriter {
  constructor(
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async write(parsed: RegionGeoSeedParseResult): Promise<RegionSeedWriteStats> {
    const existing = await this.regions.find({
      where: { code: In(parsed.regions.map((region) => region.code)) },
    });
    const byCode = new Map<string, Region>(
      existing.map((region) => [codeOf(region), region]),
    );
    const stats: RegionSeedWriteStats = {
      inserted: 0,
      updated: 0,
      unchanged: 0,
    };

    for (const type of WRITE_ORDER) {
      const seeds = parsed.regions.filter((region) => region.type === type);
      const changed: Region[] = [];
      for (const seed of seeds) {
        const patch = this.toPatch(seed, byCode);
        const current = byCode.get(seed.code);
        if (!current) {
          stats.inserted += 1;
          changed.push(this.regions.create(patch));
        } else if (isUnchanged(current, patch)) {
          stats.unchanged += 1;
        } else {
          stats.updated += 1;
          changed.push(Object.assign(current, patch));
        }
      }
      for (const region of await this.saveInBatches(changed)) {
        byCode.set(codeOf(region), region);
      }
    }

    // Coverage parents may point sideways (a state covered by a state), so
    // they are linked once every region has an id.
    const coverage: Region[] = [];
    for (const seed of parsed.regions) {
      const region = byCode.get(seed.code);
      if (!region) {
        throw new Error(`Seeded region ${seed.code} has not been written yet`);
      }
      const parentId = idOf(byCode, seed.coverageParentCode);
      if ((region.threatCoverageParentId ?? null) !== parentId) {
        region.threatCoverageParentId = parentId;
        coverage.push(region);
      }
    }
    await this.saveInBatches(coverage);
    return stats;
  }

  private toPatch(
    seed: ParsedRegionSeed,
    byCode: Map<string, Region>,
  ): RegionPatch {
    return {
      name: seed.name,
      type: seed.type,
      code: seed.code,
      parentId: idOf(byCode, seed.parentCode),
      districtId: idOf(byCode, seed.districtCode),
      threatCoverageParentId:
        byCode.get(seed.code)?.threatCoverageParentId ?? null,
      officialRegionCode: seed.officialRegionCode,
      districtName: seed.districtName,
      centerName: seed.centerName,
      centerPlaceType: seed.centerPlaceType,
      centerCode: seed.centerCode,
      geometry: seed.geometry,
      center: seed.center,
    };
  }

  private async saveInBatches(rows: Region[]): Promise<Region[]> {
    const saved: Region[] = [];
    for (let index = 0; index < rows.length; index += WRITE_BATCH_SIZE) {
      saved.push(
        ...(await this.regions.save(
          rows.slice(index, index + WRITE_BATCH_SIZE),
        )),
      );
    }
    return saved;
  }
}

/** Rows selected by `code` always carry one. */
function codeOf(region: Region): string {
  if (!region.code) {
    throw new Error(`Region ${region.id} has no code`);
  }
  return region.code;
}

function idOf(byCode: Map<string, Region>, code: string | null): string | null {
  if (!code) {
    return null;
  }
  const region = byCode.get(code);
  if (!region) {
    throw new Error(`Seeded region ${code} has not been written yet`);
  }
  return region.id;
}

/** Spatial columns come back from PostGIS rounded to nine decimals. */
const SPATIAL_KEYS: ReadonlySet<keyof RegionPatch> = new Set([
  'geometry',
  'center',
]);
const COORDINATE_TOLERANCE = 1e-8;

function isUnchanged(current: Region, patch: RegionPatch): boolean {
  return (Object.keys(patch) as Array<keyof RegionPatch>).every((key) =>
    SPATIAL_KEYS.has(key)
      ? sameGeoJson(current[key] ?? null, patch[key] ?? null)
      : isDeepStrictEqual(current[key] ?? null, patch[key] ?? null),
  );
}

/** Deep equality in which coordinates may differ by the PostGIS rounding. */
export function sameGeoJson(left: unknown, right: unknown): boolean {
  if (typeof left === 'number' && typeof right === 'number') {
    return Math.abs(left - right) <= COORDINATE_TOLERANCE;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameGeoJson(item, right[index]))
    );
  }
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const leftKeys = Object.keys(left);
    const rightRecord = right as Record<string, unknown>;
    return (
      leftKeys.length === Object.keys(right).length &&
      leftKeys.every((key) =>
        sameGeoJson((left as Record<string, unknown>)[key], rightRecord[key]),
      )
    );
  }
  return left === right;
}
