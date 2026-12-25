import type { RuntimeInsight } from './scenario-api';
import type {
  ScenarioReporter,
  ScenarioSummary,
  StepResult,
} from './scenario-runner';
import type { ScenarioStep } from './scenario-step';

export const PASS_MARK = '✔';
export const FAIL_MARK = '✘';
const SKIP_MARK = '-';

/** Prints the scenario as it runs: what happened, where to look, ✔ / ✘ per check. */
export class ConsoleScenarioReporter implements ScenarioReporter {
  constructor(private readonly write: (line: string) => void) {}

  preflight(_runtime: RuntimeInsight, notes: string[]): void {
    this.write('Ebalumba demo scenario');
    for (const note of notes) {
      this.write(`  ${note}`);
    }
  }

  stepStarted(step: ScenarioStep, index: number, total: number): void {
    this.write('');
    this.write(`[${index + 1}/${total}] ${step.title}`);
  }

  stepFinished(result: StepResult): void {
    if (result.status === 'skipped') {
      this.write(`  ${SKIP_MARK} skipped: ${result.note ?? ''}`);
      return;
    }
    for (const line of result.outcome?.happened ?? []) {
      this.write(`    ${line}`);
    }
    this.write(`  look at: ${result.step.lookAt}`);
    for (const check of result.outcome?.checks ?? []) {
      const actual =
        !check.pass && check.actual !== undefined
          ? ` (got ${check.actual})`
          : '';
      this.write(
        `  ${check.pass ? PASS_MARK : FAIL_MARK} ${check.label}${actual}`,
      );
    }
    if (result.error) {
      this.write(`  ${FAIL_MARK} ${result.error}`);
    }
    if (result.status === 'failed' && result.note) {
      this.write(`  hint: ${result.note}`);
    }
  }

  finished(summary: ScenarioSummary): void {
    this.write('');
    const mark = summary.failed === 0 ? PASS_MARK : FAIL_MARK;
    this.write(
      `${mark} ${summary.passed} passed, ${summary.failed} failed, ${summary.skipped} skipped`,
    );
    for (const result of summary.results) {
      if (result.status === 'failed') {
        this.write(`  ${FAIL_MARK} ${result.step.id}`);
      }
    }
  }
}
