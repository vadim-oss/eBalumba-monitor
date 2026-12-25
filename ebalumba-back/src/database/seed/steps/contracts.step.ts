import { Injectable } from '@nestjs/common';
import { MessageStructureContractSyncService } from '../message-structure-contract-sync.service';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';

/**
 * Syncs the message structure contract definitions and their source
 * bindings. Counts are per definition; a definition whose bindings changed
 * counts as updated.
 */
@Injectable()
export class ContractsStep implements SeedStep {
  readonly name = 'contracts';

  constructor(
    private readonly contractSync: MessageStructureContractSyncService,
  ) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const stats = await this.contractSync.sync({
      seedDir: context.seedDir,
    });
    return seedStepResult({
      inserted: stats.inserted,
      updated: stats.updated,
      unchanged: stats.unchanged,
      deleted: stats.definitionsDisabled + stats.bindingsDisabled,
    });
  }
}
