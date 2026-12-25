import type { RuntimeInsight, ScenarioApi } from './scenario-api';
import {
  failureHint,
  preflightNotes,
  runDemoScenario,
  skipReason,
  type ScenarioEventStream,
  type ScenarioReporter,
  type StepResult,
} from './scenario-runner';
import { DEMO_SCENARIO_STEPS } from './scenario-steps';
import {
  StepRequirement,
  type ScenarioContext,
  type ScenarioStep,
} from './scenario-step';

const BUDGET: RuntimeInsight['ai']['budget'] = {
  windowStartedAt: '2026-10-08T12:00:00.000Z',
  liveCallsThisMinute: 0,
  bulkCallsThisMinute: 0,
  waitingCalls: 0,
  fallbackCallsThisMinute: 0,
  fallbackCallsToday: 0,
  limits: {
    liveCallsPerMinute: 30,
    bulkCallsPerMinute: 10,
    callsPerSourcePerMinute: 6,
    callsPerOfficialSourcePerMinute: 12,
    fallbackCallsPerMinute: 5,
    fallbackCallsPerDay: 200,
  },
};

function runtime(overrides: Partial<RuntimeInsight> = {}): RuntimeInsight {
  return {
    ai: { enabled: false, provider: 'gemini', budget: BUDGET },
    rag: {
      autoResolveEnabled: true,
      retrievalMode: 'vector',
      verifiedExperiences: 109,
      corpusRevision: 2,
    },
    officialAlerts: { provider: 'demo+webhook', webhookEnabled: true },
    ...overrides,
  };
}

function api(current: RuntimeInsight = runtime()): ScenarioApi {
  return {
    health: jest.fn().mockResolvedValue({ status: 'ok' }),
    runtime: jest.fn().mockResolvedValue(current),
    regions: jest.fn().mockResolvedValue([
      {
        id: 'id-riverton',
        code: 'RIVERTON',
        name: 'Riverton',
        type: 'COMMUNITY',
      },
      { id: 'id-none', code: null, name: 'No code', type: 'COMMUNITY' },
    ]),
  } as unknown as ScenarioApi;
}

function step(
  id: string,
  run: ScenarioStep['run'],
  requires?: StepRequirement,
): ScenarioStep {
  return { id, title: id, lookAt: 'here', delayMs: 2000, requires, run };
}

function recordingReporter(): ScenarioReporter & { results: StepResult[] } {
  const results: StepResult[] = [];
  return {
    results,
    preflight: jest.fn(),
    stepStarted: jest.fn(),
    stepFinished: (result) => results.push(result),
    finished: jest.fn(),
  };
}

const passing = (label = 'ok') =>
  Promise.resolve({ happened: [], checks: [{ label, pass: true }] });

describe('runDemoScenario', () => {
  it('runs steps in order, pausing between them unless fast', async () => {
    const order: string[] = [];
    const sleep = jest.fn(() => Promise.resolve());
    const steps = ['a', 'b', 'c'].map((id) =>
      step(id, () => {
        order.push(id);
        return passing();
      }),
    );

    const summary = await runDemoScenario({
      api: api(),
      steps,
      reporter: recordingReporter(),
      fast: false,
      webhookSecret: '',
      sleep,
    });

    expect(order).toEqual(['a', 'b', 'c']);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(summary).toMatchObject({ passed: 3, failed: 0, skipped: 0 });

    sleep.mockClear();
    await runDemoScenario({
      api: api(),
      steps,
      reporter: recordingReporter(),
      fast: true,
      webhookSecret: '',
      sleep,
    });
    expect(sleep).not.toHaveBeenCalled();
  });

  it('fails a step with a failed check or an error and keeps going', async () => {
    const reporter = recordingReporter();
    const summary = await runDemoScenario({
      api: api(),
      steps: [
        step('bad-check', () =>
          Promise.resolve({
            happened: [],
            checks: [{ label: 'x', pass: false, actual: '1' }],
          }),
        ),
        step('throws', () => Promise.reject(new Error('HTTP 500'))),
        step('fine', () => passing()),
      ],
      reporter,
      fast: true,
      webhookSecret: '',
    });

    expect(summary).toMatchObject({ passed: 1, failed: 2 });
    expect(reporter.results.map((result) => result.status)).toEqual([
      'failed',
      'failed',
      'passed',
    ]);
    expect(reporter.results[1].error).toBe('HTTP 500');
  });

  it('skips optional steps and hints at the missing Local RAG corpus', async () => {
    const reporter = recordingReporter();
    const summary = await runDemoScenario({
      api: api(
        runtime({
          rag: {
            autoResolveEnabled: true,
            retrievalMode: 'vector',
            verifiedExperiences: 0,
            corpusRevision: 0,
          },
        }),
      ),
      steps: [
        step('llm', () => passing(), StepRequirement.LLM),
        step('webhook', () => passing(), StepRequirement.WEBHOOK),
        step('sse', () => passing(), StepRequirement.SSE),
        step(
          'rag',
          () =>
            Promise.resolve({
              happened: [],
              checks: [{ label: 'accepted', pass: false }],
            }),
          StepRequirement.LOCAL_RAG,
        ),
      ],
      reporter,
      fast: true,
      webhookSecret: '',
    });

    expect(summary).toMatchObject({ passed: 0, failed: 1, skipped: 3 });
    expect(reporter.results[3].note).toContain('rag:corpus:bootstrap');
  });

  it('gives steps the region codes, a run id and the SSE counts, and stops the stream', async () => {
    const stop = jest.fn().mockResolvedValue(undefined);
    const stream: ScenarioEventStream = {
      start: jest.fn().mockResolvedValue(true),
      count: (type) => (type === 'threat.updated' ? 3 : 0),
      stop,
    };
    let seen: ScenarioContext | undefined;

    await runDemoScenario({
      api: api(),
      steps: [
        step(
          'sse',
          (context) => {
            seen = context;
            return passing();
          },
          StepRequirement.SSE,
        ),
      ],
      reporter: recordingReporter(),
      fast: true,
      webhookSecret: '',
      stream,
      runId: 'run-1',
    });

    expect(seen?.regionIdByCode.get('RIVERTON')).toBe('id-riverton');
    expect(seen?.regionCodeById.size).toBe(1);
    expect(seen?.runId).toBe('run-1');
    expect(seen?.sseCount('threat.updated')).toBe(3);
    expect(stop).toHaveBeenCalled();
  });

  it('refuses to start when the backend does not answer', async () => {
    const down = api();
    (down.health as jest.Mock).mockRejectedValue(new Error('fetch failed'));

    await expect(
      runDemoScenario({
        api: down,
        steps: [],
        reporter: recordingReporter(),
        fast: true,
        webhookSecret: '',
      }),
    ).rejects.toThrow('fetch failed');
  });
});

describe('skipReason / failureHint / preflightNotes', () => {
  it('skips the LLM step only with AI off and the webhook step only without a secret', () => {
    const off = { runtime: runtime(), webhookSecret: '' };
    const on = {
      runtime: runtime({
        ai: { enabled: true, provider: 'gemini', budget: BUDGET },
      }),
      webhookSecret: 'secret',
    };
    expect(skipReason(StepRequirement.LLM, off, true)).toContain('AI_ENABLED');
    expect(skipReason(StepRequirement.LLM, on, true)).toBeNull();
    expect(skipReason(StepRequirement.WEBHOOK, off, true)).toContain(
      'OFFICIAL_ALERT_WEBHOOK_SECRET',
    );
    expect(skipReason(StepRequirement.WEBHOOK, on, true)).toBeNull();
    expect(skipReason(StepRequirement.SSE, on, false)).not.toBeNull();
    expect(skipReason(StepRequirement.LOCAL_RAG, off, false)).toBeNull();
    expect(skipReason(undefined, off, false)).toBeNull();
  });

  it('names the switch to change for a failed Local RAG or webhook step', () => {
    expect(
      failureHint(
        StepRequirement.LOCAL_RAG,
        runtime({
          rag: {
            autoResolveEnabled: false,
            retrievalMode: 'vector',
            verifiedExperiences: 109,
            corpusRevision: 2,
          },
        }),
      ),
    ).toContain('RAG_AUTO_RESOLVE_ENABLED=true');
    expect(failureHint(StepRequirement.LOCAL_RAG, runtime())).toBeUndefined();
    expect(
      failureHint(
        StepRequirement.WEBHOOK,
        runtime({
          officialAlerts: { provider: 'demo', webhookEnabled: false },
        }),
      ),
    ).toContain('OFFICIAL_ALERT_WEBHOOK_SECRET');
  });

  it('summarises the resolution paths before the first step', () => {
    const notes = preflightNotes(runtime(), { webhookSecret: '' }, true);

    expect(notes).toEqual([
      expect.stringContaining('LLM: off'),
      expect.stringContaining('109 VERIFIED experiences'),
      expect.stringContaining('the webhook step is skipped'),
      'SSE: listening on /stream',
    ]);
  });
});

describe('DEMO_SCENARIO_STEPS', () => {
  it('has unique ids and says where to look after every step', () => {
    const ids = DEMO_SCENARIO_STEPS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of DEMO_SCENARIO_STEPS) {
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.lookAt.length).toBeGreaterThan(0);
    }
  });

  it('starts with the deterministic report and needs the LLM for exactly one step', () => {
    expect(DEMO_SCENARIO_STEPS[0].id).toBe('deterministic-detection');
    expect(
      DEMO_SCENARIO_STEPS.filter(
        (item) => item.requires === StepRequirement.LLM,
      ).map((item) => item.id),
    ).toEqual(['llm-vague-message']);
  });
});
