import type {
  DemoMessageInput,
  MessageRunInsight,
  RuntimeInsight,
  ScenarioApi,
} from './scenario-api';

/** What a step needs beyond the deterministic pipeline. */
export enum StepRequirement {
  /** A VERIFIED Local RAG corpus and RAG_AUTO_RESOLVE_ENABLED=true. */
  LOCAL_RAG = 'LOCAL_RAG',
  /** AI_ENABLED=true and a provider key; skipped otherwise. */
  LLM = 'LLM',
  /** The webhook secret on both sides; skipped when the scenario has none. */
  WEBHOOK = 'WEBHOOK',
  /** An open SSE stream; skipped when it could not be opened. */
  SSE = 'SSE',
}

export interface ScenarioCheck {
  label: string;
  pass: boolean;
  /** What was actually seen, printed for a failed check. */
  actual?: string;
}

export interface StepOutcome {
  /** One line per notable fact, printed under the step title. */
  happened: string[];
  checks: ScenarioCheck[];
}

/** State shared by the steps of one scenario run. */
export interface ScenarioContext {
  readonly api: ScenarioApi;
  readonly runtime: RuntimeInsight;
  /** Seed region code -> region id and back. */
  readonly regionIdByCode: ReadonlyMap<string, string>;
  readonly regionCodeById: ReadonlyMap<string, string>;
  readonly webhookSecret: string;
  /** Event type -> count received on the SSE stream so far. */
  readonly sseCount: (type: string) => number;
  /** Message key (a step-local name) -> stored raw message id. */
  readonly messages: Map<string, string>;
  /** Values one step leaves for a later one (event ids, confidences). */
  readonly memory: Map<string, string | number>;
  /** Unique per run, so re-running against the same backend posts new messages. */
  readonly runId: string;
}

export interface ScenarioStep {
  readonly id: string;
  readonly title: string;
  /** Where to look in the client or the API after this step. */
  readonly lookAt: string;
  readonly requires?: StepRequirement;
  /** Pause before the step in normal (not --fast) mode. */
  readonly delayMs: number;
  run(context: ScenarioContext): Promise<StepOutcome>;
}

/** Posts one message (with a run-unique id) and returns its stored understanding. */
export async function postAndInspect(
  context: ScenarioContext,
  key: string,
  message: Omit<DemoMessageInput, 'externalMessageId'> & {
    replyToKey?: string;
  },
): Promise<MessageRunInsight> {
  const { replyToKey, ...input } = message;
  const posted = await context.api.postMessage({
    ...input,
    externalMessageId: `${context.runId}-${key}`,
    replyToExternalMessageId: replyToKey
      ? `${context.runId}-${replyToKey}`
      : undefined,
  });
  context.messages.set(key, posted.rawMessageId);
  return context.api.messageRun(posted.rawMessageId);
}
