import { Injectable } from '@nestjs/common';
import { ThreatDetectionRuleSyncService } from '../threat-detection-rule-sync.service';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';

/**
 * Syncs `threat-detection-rules.json` and reloads the in-memory registry.
 * Rules the sync disabled (absent from the file) count as deleted.
 */
@Injectable()
export class DetectionRulesStep implements SeedStep {
  readonly name = 'rules';

  constructor(private readonly ruleSync: ThreatDetectionRuleSyncService) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const stats = await this.ruleSync.sync({
      seedDir: context.seedDir,
    });
    return seedStepResult({
      inserted: stats.inserted,
      updated: stats.updated,
      unchanged: stats.unchanged,
      deleted: stats.disabled,
    });
  }
}
