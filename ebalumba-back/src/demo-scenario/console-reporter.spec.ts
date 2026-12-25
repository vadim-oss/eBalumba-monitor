import {
  ConsoleScenarioReporter,
  FAIL_MARK,
  PASS_MARK,
} from './console-reporter';
import type { RuntimeInsight } from './scenario-api';
import { DEMO_SCENARIO_STEPS } from './scenario-steps';
import type { ScenarioStep } from './scenario-step';

const TOTAL = DEMO_SCENARIO_STEPS.length;

const STEP: ScenarioStep = {
  id: 'deterministic-detection',
  title: 'Deterministic detection',
  lookAt: 'the map',
  delayMs: 0,
  run: () => Promise.resolve({ happened: [], checks: [] }),
};

describe('ConsoleScenarioReporter', () => {
  function reporter() {
    const lines: string[] = [];
    return {
      lines,
      subject: new ConsoleScenarioReporter((line) => lines.push(line)),
    };
  }

  it('prints what happened, where to look and a mark per check', () => {
    const { lines, subject } = reporter();

    subject.stepStarted(STEP, 0, TOTAL);
    subject.stepFinished({
      step: STEP,
      status: 'failed',
      outcome: {
        happened: ['path DETERMINISTIC'],
        checks: [
          { label: 'one signal', pass: true },
          { label: 'in Riverton', pass: false, actual: '"OAKRIDGE"' },
        ],
      },
      note: 'start the backend with X',
    });

    expect(lines).toEqual([
      '',
      `[1/${TOTAL}] Deterministic detection`,
      '    path DETERMINISTIC',
      '  look at: the map',
      `  ${PASS_MARK} one signal`,
      `  ${FAIL_MARK} in Riverton (got "OAKRIDGE")`,
      '  hint: start the backend with X',
    ]);
  });

  it('prints the skip reason, the preflight notes and the totals', () => {
    const { lines, subject } = reporter();

    subject.preflight({} as RuntimeInsight, ['LLM: off']);
    subject.stepFinished({ step: STEP, status: 'skipped', note: 'AI is off' });
    subject.finished({
      results: [{ step: STEP, status: 'failed', error: 'HTTP 500' }],
      passed: 13,
      failed: 1,
      skipped: 1,
    });

    expect(lines).toEqual([
      'Ebalumba demo scenario',
      '  LLM: off',
      '  - skipped: AI is off',
      '',
      `${FAIL_MARK} 13 passed, 1 failed, 1 skipped`,
      `  ${FAIL_MARK} deterministic-detection`,
    ]);
  });
});
