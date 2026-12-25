import type { RuntimeInsight, ScenarioApi } from './scenario-api';
import {
  StepRequirement,
  type ScenarioContext,
  type ScenarioStep,
  type StepOutcome,
} from './scenario-step';

export type StepStatus = 'passed' | 'failed' | 'skipped';

export interface StepResult {
  step: ScenarioStep;
  status: StepStatus;
  outcome?: StepOutcome;
  /** Why the step was skipped, or what to fix when it failed. */
  note?: string;
  /** The error that stopped the step (HTTP failure, unexpected answer). */
  error?: string;
}

export interface ScenarioSummary {
  results: StepResult[];
  passed: number;
  failed: number;
  skipped: number;
}

export interface ScenarioReporter {
  preflight(runtime: RuntimeInsight, notes: string[]): void;
  stepStarted(step: ScenarioStep, index: number, total: number): void;
  stepFinished(result: StepResult): void;
  finished(summary: ScenarioSummary): void;
}

/** Live event stream of the backend (see `SseRecorder`). */
export interface ScenarioEventStream {
  start(): Promise<boolean>;
  count(type: string): number;
  stop(): Promise<void>;
}

export interface ScenarioRunOptions {
  api: ScenarioApi;
  steps: readonly ScenarioStep[];
  reporter: ScenarioReporter;
  /** Skip the pauses between steps. */
  fast: boolean;
  /** OFFICIAL_ALERT_WEBHOOK_SECRET of the backend; empty skips the webhook step. */
  webhookSecret: string;
  stream?: ScenarioEventStream | null;
  sleep?: (ms: number) => Promise<void>;
  runId?: string;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs the steps strictly one after another against a running backend and
 * reports each step's checks. Steps whose optional requirement is missing
 * (no LLM, no webhook secret, no SSE) are skipped with the reason; a failing
 * check, a missing Local RAG corpus or an HTTP error fails the step. Never
 * throws for a failed step; the summary carries the counts.
 */
export async function runDemoScenario(
  options: ScenarioRunOptions,
): Promise<ScenarioSummary> {
  const { api, reporter } = options;
  await api.health();
  const [runtime, regions] = await Promise.all([api.runtime(), api.regions()]);
  const streamOpen = options.stream ? await options.stream.start() : false;
  const coded = regions.filter(
    (region): region is typeof region & { code: string } => region.code != null,
  );
  const context: ScenarioContext = {
    api,
    runtime,
    regionIdByCode: new Map(coded.map((region) => [region.code, region.id])),
    regionCodeById: new Map(coded.map((region) => [region.id, region.code])),
    webhookSecret: options.webhookSecret,
    sseCount: (type) => options.stream?.count(type) ?? 0,
    messages: new Map(),
    memory: new Map(),
    runId: options.runId ?? `s${Date.now().toString(36)}`,
  };
  reporter.preflight(runtime, preflightNotes(runtime, options, streamOpen));
  const results: StepResult[] = [];
  try {
    for (const [index, step] of options.steps.entries()) {
      if (!options.fast && index > 0 && step.delayMs > 0) {
        await (options.sleep ?? defaultSleep)(step.delayMs);
      }
      reporter.stepStarted(step, index, options.steps.length);
      const result = await runStep(step, context, streamOpen);
      results.push(result);
      reporter.stepFinished(result);
    }
  } finally {
    await options.stream?.stop();
  }
  const summary = summarize(results);
  reporter.finished(summary);
  return summary;
}

async function runStep(
  step: ScenarioStep,
  context: ScenarioContext,
  streamOpen: boolean,
): Promise<StepResult> {
  const skip = skipReason(step.requires, context, streamOpen);
  if (skip) {
    return { step, status: 'skipped', note: skip };
  }
  try {
    const outcome = await step.run(context);
    const passed = outcome.checks.every((check) => check.pass);
    return {
      step,
      status: passed ? 'passed' : 'failed',
      outcome,
      note: passed ? undefined : failureHint(step.requires, context.runtime),
    };
  } catch (error) {
    return {
      step,
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      note: failureHint(step.requires, context.runtime),
    };
  }
}

export function skipReason(
  requirement: StepRequirement | undefined,
  context: Pick<ScenarioContext, 'runtime' | 'webhookSecret'>,
  streamOpen: boolean,
): string | null {
  switch (requirement) {
    case StepRequirement.LLM:
      return context.runtime.ai.enabled
        ? null
        : 'AI_ENABLED=false: set AI_ENABLED=true and a provider key to see the LLM path';
    case StepRequirement.WEBHOOK:
      return context.webhookSecret
        ? null
        : 'no webhook secret: set OFFICIAL_ALERT_WEBHOOK_SECRET for the backend and the scenario (or pass --webhook-secret)';
    case StepRequirement.SSE:
      return streamOpen ? null : 'the SSE stream could not be opened';
    default:
      return null;
  }
}

/** What to change in the deployment when a step with this requirement fails. */
export function failureHint(
  requirement: StepRequirement | undefined,
  runtime: RuntimeInsight,
): string | undefined {
  if (requirement === StepRequirement.LOCAL_RAG) {
    if (!runtime.rag.autoResolveEnabled) {
      return 'Local RAG auto-resolve is off: start the backend with RAG_AUTO_RESOLVE_ENABLED=true';
    }
    if (runtime.rag.verifiedExperiences === 0) {
      return 'the Local RAG corpus is empty: the backend stores it at startup unless RAG_CORPUS_BOOTSTRAP_ON_BOOT=false or embeddings were unavailable (see its startup warning); restart it, or store it now with `npm run rag:corpus:bootstrap`';
    }
  }
  if (
    requirement === StepRequirement.WEBHOOK &&
    !runtime.officialAlerts.webhookEnabled
  ) {
    return 'the backend does not accept the webhook: set OFFICIAL_ALERT_WEBHOOK_SECRET for the backend too (OFFICIAL_ALERT_PROVIDER demo or webhook)';
  }
  return undefined;
}

export function preflightNotes(
  runtime: RuntimeInsight,
  options: Pick<ScenarioRunOptions, 'webhookSecret'>,
  streamOpen: boolean,
): string[] {
  const { ai, rag, officialAlerts } = runtime;
  const ragReady = rag.autoResolveEnabled && rag.verifiedExperiences > 0;
  return [
    ai.enabled
      ? `LLM: on (${ai.provider}); one vague message shows the LLM path`
      : 'LLM: off; every step resolves by rule, contract or Local RAG (the LLM step is skipped)',
    `Local RAG: auto-resolve ${rag.autoResolveEnabled ? 'on' : 'OFF'}, ${rag.verifiedExperiences} VERIFIED experiences (corpus revision ${rag.corpusRevision}, ${rag.retrievalMode} retrieval)${ragReady ? '' : ` - the reply and advisory steps will fail: ${failureHint(StepRequirement.LOCAL_RAG, runtime) ?? ''}`}`,
    `Official alerts: provider ${officialAlerts.provider}, webhook ${officialAlerts.webhookEnabled ? 'open' : 'closed'}${options.webhookSecret ? '' : ' (no secret here: the webhook step is skipped)'}`,
    `SSE: ${streamOpen ? 'listening on /stream' : 'not connected'}`,
  ];
}

function summarize(results: StepResult[]): ScenarioSummary {
  const count = (status: StepStatus) =>
    results.filter((result) => result.status === status).length;
  return {
    results,
    passed: count('passed'),
    failed: count('failed'),
    skipped: count('skipped'),
  };
}
