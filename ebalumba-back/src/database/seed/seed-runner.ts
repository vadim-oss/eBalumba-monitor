import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import { resolveSeedDir } from './seed-files';
import {
  isSeedStepNoop,
  SEED_STEPS,
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepTotal,
} from './seed-step';

export interface SeedStepReport {
  name: string;
  result: SeedStepResult;
}

export interface SeedRunSummary {
  displayDir: string;
  steps: SeedStepReport[];
}

/**
 * Runs the seed steps in their declared order, each awaited before the next
 * (later steps resolve codes written by earlier ones), and logs one summary
 * line. Called by the application bootstrap before anything reads the
 * catalogues; a failing step aborts startup so the application does not run
 * on a half-seeded database.
 */
@Injectable()
export class SeedRunner {
  private readonly logger = new Logger(SeedRunner.name);

  constructor(
    @Inject(SEED_STEPS) private readonly steps: readonly SeedStep[],
    private readonly appConfig: AppConfig,
  ) {}

  async run(): Promise<SeedRunSummary> {
    const configured = this.appConfig.seed.dir();
    const context: SeedContext = {
      seedDir: resolveSeedDir(configured),
      displayDir: configured,
    };
    const reports: SeedStepReport[] = [];
    for (const step of this.steps) {
      reports.push({ name: step.name, result: await step.run(context) });
    }
    const summary = { displayDir: context.displayDir, steps: reports };
    this.logger.log(formatSeedSummary(summary));
    return summary;
  }
}

/**
 * `Seed completed from ./seeds: regions 92 (unchanged), aliases 240 (+3)`.
 * Steps that had nothing to seed are left out.
 */
export function formatSeedSummary(summary: SeedRunSummary): string {
  const parts = summary.steps
    .filter((report) => !isSeedStepNoop(report.result))
    .map(
      (report) =>
        `${report.name} ${seedStepTotal(report.result)} (${describeChanges(report.result)})`,
    );
  const body = parts.length > 0 ? parts.join(', ') : 'nothing to seed';
  return `Seed completed from ${summary.displayDir}: ${body}`;
}

function describeChanges(result: SeedStepResult): string {
  const changes: string[] = [];
  if (result.inserted > 0) {
    changes.push(`+${result.inserted}`);
  }
  if (result.updated > 0) {
    changes.push(`${result.updated} updated`);
  }
  if (result.deleted > 0) {
    changes.push(`${result.deleted} removed`);
  }
  return changes.length > 0 ? changes.join(', ') : 'unchanged';
}
