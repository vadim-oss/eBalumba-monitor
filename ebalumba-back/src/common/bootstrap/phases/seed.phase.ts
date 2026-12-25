import { Injectable } from '@nestjs/common';
import { SeedRunner } from '../../../database/seed/seed-runner';
import { BootstrapPhase } from '../bootstrap-phase';

/** Brings reference data in line with the seed directory; the runner logs its own summary. */
@Injectable()
export class SeedPhase implements BootstrapPhase {
  readonly name = 'seed';

  constructor(private readonly seedRunner: SeedRunner) {}

  async run(): Promise<null> {
    await this.seedRunner.run();
    return null;
  }
}
