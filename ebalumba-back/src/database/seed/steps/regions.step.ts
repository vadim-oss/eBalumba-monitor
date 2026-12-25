import { Injectable } from '@nestjs/common';
import { OfficialAlertService } from '../../../official-alert/official-alert.service';
import { RegionGeoSeedService } from '../region-geo-seed.service';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';

/**
 * Upserts the area regions of `regions.geo.json` and rebuilds the official
 * alert coverage index, which is derived from the region tree.
 */
@Injectable()
export class RegionsStep implements SeedStep {
  readonly name = 'regions';

  constructor(
    private readonly regionSeed: RegionGeoSeedService,
    private readonly officialAlerts: OfficialAlertService,
  ) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const stats = await this.regionSeed.sync(context.seedDir);
    if (!stats) {
      return seedStepResult();
    }
    if (stats.inserted > 0 || stats.updated > 0) {
      await this.officialAlerts.refreshCoverageIndex();
    }
    return seedStepResult(stats);
  }
}
