import { expectEqual, expectThat, messageLines } from '../scenario-checks';
import { INFO_EVENT } from './context.steps';
import {
  postAndInspect,
  StepRequirement,
  type ScenarioCheck,
  type ScenarioContext,
  type ScenarioStep,
} from '../scenario-step';

const WEBHOOK_DELIVERED = 'webhookDelivered';

/** Region and type the demo timeline never scripts, so the two never collide. */
const WEBHOOK_REGION = 'HIGHMOOR';
const WEBHOOK_ALERT_TYPE = 'WILDFIRE';

async function highmoorWildfire(context: ScenarioContext) {
  const regionId = context.regionIdByCode.get(WEBHOOK_REGION);
  return (await context.api.currentOfficialAlerts()).find(
    (alert) =>
      alert.alertType === WEBHOOK_ALERT_TYPE &&
      alert.coverage.some(
        (cover) => cover.regionId === regionId && cover.mode === 'DIRECT',
      ),
  );
}

/** An external alerting system pushes an official alert, signed with HMAC. */
export const officialAlertWebhookStep: ScenarioStep = {
  id: 'official-alert-webhook',
  title: 'Official alert over the signed webhook: WILDFIRE RED for Highmoor',
  lookAt:
    'GET /official-alerts/current fills Highmoor red; SSE emits official-alert.updated. A delivery with a wrong signature is refused with 401.',
  requires: StepRequirement.WEBHOOK,
  delayMs: 3000,
  async run(context) {
    context.memory.set(WEBHOOK_DELIVERED, 1);
    const at = new Date().toISOString();
    const change = (active: boolean, level: string | null) => ({
      regionCode: WEBHOOK_REGION,
      alertType: WEBHOOK_ALERT_TYPE,
      level,
      active,
      occurredAt: at,
    });
    const forged = await context.api.sendOfficialAlertWebhook(
      [change(true, 'RED')],
      context.webhookSecret,
      '0'.repeat(64),
    );
    // Clear first, so a repeated run changes the state (and emits SSE) again.
    await context.api.sendOfficialAlertWebhook(
      [change(false, null)],
      context.webhookSecret,
    );
    const delivered = await context.api.sendOfficialAlertWebhook(
      [change(true, 'RED')],
      context.webhookSecret,
    );
    const alert = await highmoorWildfire(context);
    return {
      happened: [
        `forged signature -> HTTP ${forged.status}`,
        `signed delivery -> HTTP ${delivered.status}, changed ${delivered.changedRegionCodes.join(', ') || 'nothing'}`,
        `official alert ${alert ? `${alert.alertType} ${alert.alertLevel ?? '-'} active=${alert.active}` : 'not listed'}`,
      ],
      checks: [
        expectEqual('a wrong signature is refused', forged.status, 401),
        expectEqual(
          'the signed delivery changes Highmoor',
          [delivered.status, delivered.changedRegionCodes],
          [200, [WEBHOOK_REGION]],
        ),
        expectEqual(
          'GET /official-alerts/current shows Highmoor WILDFIRE RED',
          alert && [alert.active, alert.alertLevel],
          [true, 'RED'],
        ),
      ],
    };
  },
};

/** A message no rule, alias or verified neighbour settles: the LLM decides. */
export const vagueMessageStep: ScenarioStep = {
  id: 'llm-vague-message',
  title: 'LLM path: a deliberately vague message',
  lookAt:
    'The run shows the LLM provider and model that answered (and, with LANGSMITH_TRACING=true, a trace in LangSmith).',
  requires: StepRequirement.LLM,
  delayMs: 3000,
  async run(context) {
    const insight = await postAndInspect(context, 'vague', {
      sourceExternalId: 'northfield-watch',
      text: 'Folks near Northgate, the sky out west looks really nasty, I would get the kids inside',
    });
    return {
      happened: messageLines(insight),
      checks: [
        expectThat(
          'the message was resolved with an LLM call',
          insight.run?.llm.provider != null,
          insight.run?.llm,
        ),
      ],
    };
  },
};

const SSE_EVENT_TYPES = [
  'threat.updated',
  'info.updated',
  'official-alert.updated',
] as const;
export type SseEventType = (typeof SSE_EVENT_TYPES)[number];

/** Which earlier steps changed something that must have gone out over SSE. */
export interface SseExpectations {
  /** The webhook step ran: it changed an official alert during the scenario. */
  webhookRan: boolean;
  /** A step created an info event. */
  infoCreated: boolean;
}

/**
 * The SSE checks of the delivery step. Every event type is checked only when
 * the scenario itself caused such a change, and then a count of 0 fails. The
 * official alert check therefore needs the webhook step: the demo timeline's
 * own changes happen minutes after boot, not inside the scenario window, so
 * without the webhook nothing is expected and the step says so in a note
 * instead of reporting a check it could not fail.
 */
export function sseDeliveryChecks(
  count: (type: SseEventType) => number,
  expected: SseExpectations,
): { checks: ScenarioCheck[]; notes: string[] } {
  const wanted: Array<[SseEventType, boolean, string]> = [
    ['threat.updated', true, ''],
    ['info.updated', expected.infoCreated, 'no step created an info event'],
    [
      'official-alert.updated',
      expected.webhookRan,
      'the webhook step was skipped, so no official alert changed during the scenario (the demo timeline changes alerts minutes after boot)',
    ],
  ];
  const checks: ScenarioCheck[] = [];
  const notes: string[] = [];
  for (const [type, isExpected, whyNot] of wanted) {
    if (isExpected) {
      checks.push(
        expectThat(`${type} was emitted`, count(type) > 0, count(type)),
      );
    } else {
      notes.push(`${type} not checked: ${whyNot}`);
    }
  }
  return { checks, notes };
}

/** Clients were told about everything above over SSE. */
export const sseDeliveryStep: ScenarioStep = {
  id: 'sse-delivery',
  title: 'Live delivery: what the SSE stream sent while the scenario ran',
  lookAt:
    'GET /api/v1/stream is what the Flutter client listens to; every event change above went out as threat.updated / info.updated / official-alert.updated.',
  requires: StepRequirement.SSE,
  delayMs: 1000,
  async run(context) {
    const count = (type: SseEventType) => context.sseCount(type);
    const { checks, notes } = sseDeliveryChecks(count, {
      webhookRan: context.memory.has(WEBHOOK_DELIVERED),
      infoCreated: context.memory.has(INFO_EVENT),
    });
    return {
      happened: [
        SSE_EVENT_TYPES.map((type) => `${type} x${count(type)}`).join(', '),
        ...notes,
      ],
      checks,
    };
  },
};
