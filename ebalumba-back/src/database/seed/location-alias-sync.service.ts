import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AliasKind, SeedOrigin, RegionType } from '../../common/enums';
import { LocationAlias } from '../../geo/entities/location-alias.entity';
import { Region } from '../../geo/entities/region.entity';
import { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import {
  loadLocationAliasSeeds,
  LocationAliasSeed,
} from './location-alias-seed.loader';
import { loadRegionSeedFeatures } from './region-geo-seed.loader';

import { saveInBatches } from './seed-sync.util';

const WRITE_BATCH_SIZE = 500;

const ALIAS_REGION_TYPES = [
  RegionType.COUNTRY,
  RegionType.STATE,
  RegionType.DISTRICT,
  RegionType.COMMUNITY,
];

/**
 * What to sync: the region and alias files of a seed directory, or seeds
 * that are already resolved. Aliases absent from the seed stay and count as
 * unchanged.
 */
export type LocationAliasSyncOptions =
  { seedDir: string } | { seeds: LocationAliasSeed[] };

export interface LocationAliasSyncStats {
  loaded: number;
  inserted: number;
  updated: number;
  unchanged: number;
  skippedMissingRegion: number;
  settlementAliases: number;
}

interface DesiredAlias {
  phrase: string;
  normalizedPhrase: string;
  regionId: string;
  kind: AliasKind;
  confidence: number;
  source: SeedOrigin.SEED;
  scopeStateName: null;
  scopeDistrictName: null;
  scopeSourceId: null;
  settlementPlaceType: string | null;
  isCommunityCenter: boolean | null;
}

@Injectable()
export class LocationAliasSyncService {
  constructor(
    private readonly aliasIndex: LocationAliasIndexService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async sync(
    options: LocationAliasSyncOptions,
  ): Promise<LocationAliasSyncStats> {
    const stats = await this.dataSource.transaction(async (manager) =>
      this.syncWith(
        manager.getRepository(Region),
        manager.getRepository(LocationAlias),
        options,
      ),
    );

    this.aliasIndex.invalidate();
    return stats;
  }

  private async syncWith(
    regions: Repository<Region>,
    aliases: Repository<LocationAlias>,
    options: LocationAliasSyncOptions,
  ): Promise<LocationAliasSyncStats> {
    const seeds =
      'seeds' in options ? options.seeds : loadSeeds(options.seedDir);
    const targets = await regions.find({
      where: ALIAS_REGION_TYPES.map((type) => ({ type })),
    });
    const { desired, skippedMissingRegion } = desiredAliases(
      seeds,
      uniqueRegionsByCode(targets),
    );
    const existing = await aliases.find();
    const upserts = planUpserts(aliases, desired, existing);
    const absentFromSeed = existing.filter(
      (row) => !desired.has(aliasKey(row.normalizedPhrase, row.regionId)),
    ).length;

    await saveInBatches(
      aliases,
      [...upserts.toInsert, ...upserts.toUpdate],
      WRITE_BATCH_SIZE,
    );

    return {
      loaded: desired.size,
      inserted: upserts.toInsert.length,
      updated: upserts.toUpdate.length,
      unchanged: upserts.unchanged + absentFromSeed,
      skippedMissingRegion,
      settlementAliases: [...desired.values()].filter(
        (alias) => alias.kind === AliasKind.SETTLEMENT,
      ).length,
    };
  }
}

function loadSeeds(seedDir: string): LocationAliasSeed[] {
  const features = loadRegionSeedFeatures(seedDir);
  return features ? loadLocationAliasSeeds(features, seedDir) : [];
}

function uniqueRegionsByCode(regions: Region[]): Map<string, Region> {
  const byCode = new Map<string, Region>();
  const duplicates = new Set<string>();
  for (const region of regions) {
    if (!region.code) {
      continue;
    }
    if (byCode.has(region.code) || duplicates.has(region.code)) {
      byCode.delete(region.code);
      duplicates.add(region.code);
      continue;
    }
    byCode.set(region.code, region);
  }
  return byCode;
}

function desiredAliases(
  seeds: LocationAliasSeed[],
  byCode: Map<string, Region>,
): { desired: Map<string, DesiredAlias>; skippedMissingRegion: number } {
  const desired = new Map<string, DesiredAlias>();
  let skippedMissingRegion = 0;
  for (const seed of seeds) {
    const region = byCode.get(seed.regionCode);
    if (!region) {
      skippedMissingRegion += 1;
      continue;
    }
    desired.set(aliasKey(seed.normalizedPhrase, region.id), {
      phrase: seed.phrase,
      normalizedPhrase: seed.normalizedPhrase,
      regionId: region.id,
      kind: seed.kind,
      confidence: seed.confidence,
      source: SeedOrigin.SEED,
      scopeStateName: null,
      scopeDistrictName: null,
      scopeSourceId: null,
      settlementPlaceType: seed.settlementPlaceType,
      isCommunityCenter: seed.isCommunityCenter,
    });
  }
  return { desired, skippedMissingRegion };
}

function planUpserts(
  aliases: Repository<LocationAlias>,
  desired: Map<string, DesiredAlias>,
  existing: LocationAlias[],
): { toInsert: LocationAlias[]; toUpdate: LocationAlias[]; unchanged: number } {
  const existingByKey = new Map(
    existing.map((alias) => [
      aliasKey(alias.normalizedPhrase, alias.regionId),
      alias,
    ]),
  );
  const toInsert: LocationAlias[] = [];
  const toUpdate: LocationAlias[] = [];
  let unchanged = 0;
  for (const [key, next] of desired) {
    const current = existingByKey.get(key);
    if (!current) {
      toInsert.push(newAuthoritativeAlias(aliases, next));
    } else if (isUnchangedAuthoritative(current, next)) {
      unchanged += 1;
    } else {
      applyDesiredAlias(current, next);
      toUpdate.push(current);
    }
  }
  return { toInsert, toUpdate, unchanged };
}

function newAuthoritativeAlias(
  aliases: Repository<LocationAlias>,
  next: DesiredAlias,
): LocationAlias {
  return aliases.create({
    phrase: next.phrase,
    normalizedPhrase: next.normalizedPhrase,
    kind: next.kind,
    regionId: next.regionId,
    scopeStateName: next.scopeStateName,
    scopeDistrictName: next.scopeDistrictName,
    scopeSourceId: next.scopeSourceId,
    settlementPlaceType: next.settlementPlaceType,
    isCommunityCenter: next.isCommunityCenter,
    confidence: next.confidence,
    source: next.source,
    lastSeenAt: new Date(),
  });
}

function applyDesiredAlias(current: LocationAlias, next: DesiredAlias): void {
  current.phrase = next.phrase;
  current.kind = next.kind;
  current.confidence = next.confidence;
  current.source = next.source;
  current.scopeStateName = next.scopeStateName;
  current.scopeDistrictName = next.scopeDistrictName;
  current.scopeSourceId = next.scopeSourceId;
  current.settlementPlaceType = next.settlementPlaceType;
  current.isCommunityCenter = next.isCommunityCenter;
}

function aliasKey(normalizedPhrase: string, regionId: string): string {
  return `${normalizedPhrase}\0${regionId}`;
}

function isUnchangedAuthoritative(
  current: LocationAlias,
  next: DesiredAlias,
): boolean {
  return (
    current.phrase === next.phrase &&
    current.kind === next.kind &&
    Number(current.confidence) === Number(next.confidence) &&
    current.source === next.source &&
    (current.scopeStateName ?? null) === next.scopeStateName &&
    (current.scopeDistrictName ?? null) === next.scopeDistrictName &&
    (current.scopeSourceId ?? null) === next.scopeSourceId &&
    (current.settlementPlaceType ?? null) === next.settlementPlaceType &&
    (current.isCommunityCenter ?? null) === next.isCommunityCenter
  );
}
