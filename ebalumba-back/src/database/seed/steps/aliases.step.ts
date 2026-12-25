import { Injectable } from '@nestjs/common';
import { LocationAliasSyncService } from '../location-alias-sync.service';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';

/** Syncs `location-aliases.json` plus the settlement names of the region seed. */
@Injectable()
export class AliasesStep implements SeedStep {
  readonly name = 'aliases';

  constructor(private readonly aliasSync: LocationAliasSyncService) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const stats = await this.aliasSync.sync({
      seedDir: context.seedDir,
    });
    return seedStepResult(stats);
  }
}
