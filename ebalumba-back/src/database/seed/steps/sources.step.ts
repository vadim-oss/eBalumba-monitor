import { Injectable } from '@nestjs/common';
import { SourceSeedService } from '../source-seed.service';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';

/**
 * Inserts the sources of `sources.json` that do not exist yet. Existing rows
 * keep their operator-tuned values, so they always count as unchanged.
 */
@Injectable()
export class SourcesStep implements SeedStep {
  readonly name = 'sources';

  constructor(private readonly sourceSeed: SourceSeedService) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const stats = await this.sourceSeed.seed(context.seedDir);
    return seedStepResult({
      inserted: stats.inserted,
      unchanged: stats.seeds - stats.inserted,
    });
  }
}
