import type {
  MessageRunInsight,
  PublicThreatEvent,
  ScenarioApi,
} from '../scenario-api';
import type { ScenarioContext } from '../scenario-step';
import { REPLY_HAIL_EVENT } from './context.steps';
import { allClearStep, sourceEditRetractionStep } from './lifecycle.steps';

const HAIL_LABEL = 'the Riverton hail is still listed';
const OAKRIDGE_LABEL =
  'GET /threats/current does not list the Oakridge flood any more';

function threat(id: string): PublicThreatEvent {
  return {
    id,
    version: 1,
    threatType: 'STORM_HAIL',
    status: 'ACTIVE',
    scopeType: 'COMMUNITY',
    confidence: 0.9,
    movementDirection: null,
    region: {
      stateId: null,
      stateName: null,
      communityId: null,
      communityName: null,
    },
  };
}

function context(options: {
  memory?: Record<string, string>;
  messages?: Record<string, string>;
  threats?: PublicThreatEvent[];
}): ScenarioContext {
  const insight = {
    run: null,
    signals: [],
    edited: true,
    processingStatus: 'PROCESSED',
  } as unknown as MessageRunInsight;
  const api: Partial<ScenarioApi> = {
    postMessage: () =>
      Promise.resolve({ rawMessageId: 'raw-1', processingStatus: 'PROCESSED' }),
    editMessage: () =>
      Promise.resolve({ rawMessageId: 'raw-1', processingStatus: 'PROCESSED' }),
    messageRun: () => Promise.resolve(insight),
    currentThreats: () => Promise.resolve(options.threats ?? []),
  };
  return {
    api: api as ScenarioApi,
    memory: new Map(Object.entries(options.memory ?? {})),
    messages: new Map(Object.entries(options.messages ?? {})),
    runId: 'run',
  } as unknown as ScenarioContext;
}

describe('allClearStep', () => {
  it('fails the hail check when the reply step recorded no hail event', async () => {
    const outcome = await allClearStep.run(context({}));

    expect(outcome.checks.find((check) => check.label === HAIL_LABEL)).toEqual({
      label: HAIL_LABEL,
      pass: false,
      actual: 'no hail event id recorded by the previous step',
    });
  });

  it('passes the hail check when the recorded hail is still listed', async () => {
    const outcome = await allClearStep.run(
      context({
        memory: { [REPLY_HAIL_EVENT]: 'hail-1' },
        threats: [threat('hail-1')],
      }),
    );

    expect(
      outcome.checks.find((check) => check.label === HAIL_LABEL)?.pass,
    ).toBe(true);
  });
});

describe('sourceEditRetractionStep', () => {
  it('fails the listing check when the previous step recorded no Oakridge event', async () => {
    const outcome = await sourceEditRetractionStep.run(
      context({ messages: { oakridge: 'raw-1' } }),
    );

    expect(
      outcome.checks.find((check) => check.label === OAKRIDGE_LABEL),
    ).toEqual({
      label: OAKRIDGE_LABEL,
      pass: false,
      actual: 'no Oakridge flood event id recorded by the previous step',
    });
  });

  it('passes the listing check when the recorded Oakridge event is gone', async () => {
    const outcome = await sourceEditRetractionStep.run(
      context({
        messages: { oakridge: 'raw-1' },
        memory: { oakridgeEventId: 'flood-1' },
        threats: [threat('other')],
      }),
    );

    expect(
      outcome.checks.find((check) => check.label === OAKRIDGE_LABEL)?.pass,
    ).toBe(true);
  });
});
