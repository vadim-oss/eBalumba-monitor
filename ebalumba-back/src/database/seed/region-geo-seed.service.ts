import { Injectable } from '@nestjs/common';
import { loadRegionSeedFeatures } from './region-geo-seed.loader';
import { parseRegionGeoSeed } from './parsers/region-geo.parser';
import {
  RegionGeoSeedWriter,
  RegionSeedWriteStats,
} from './region-geo-seed.writer';

export interface RegionSeedSyncStats extends RegionSeedWriteStats {
  regions: number;
  settlements: number;
}

/**
 * Keeps the `regions` table in line with `regions.geo.json`. Returns `null`
 * when the seed directory has no region file (nothing to seed).
 */
@Injectable()
export class RegionGeoSeedService {
  constructor(private readonly writer: RegionGeoSeedWriter) {}

  async sync(seedDir: string): Promise<RegionSeedSyncStats | null> {
    const features = loadRegionSeedFeatures(seedDir);
    if (!features) {
      return null;
    }
    const parsed = parseRegionGeoSeed(features);
    const written = await this.writer.write(parsed);
    return {
      regions: parsed.regions.length,
      settlements: parsed.settlements.length,
      ...written,
    };
  }
}
