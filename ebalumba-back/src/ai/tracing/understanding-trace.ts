import type { SourceType } from '../../common/enums';
import type { ProcessingState } from '../../processing/state/processing-state';

/** Tag shared by every traced run of the understanding pipeline. */
const UNDERSTANDING_TRACE_TAG = 'understanding';

/**
 * Pipeline stage of a traced run, also used as a tag: the whole graph run of
 * one message, the structured claim-linking call, or the ambiguity agent.
 */
export const TRACE_STAGES = {
  graph: 'graph',
  claimLinking: 'claim-linking',
  ambiguityAgent: 'ambiguity-agent',
} as const;
export type TraceStage = (typeof TRACE_STAGES)[keyof typeof TRACE_STAGES];

const RUN_NAMES: Record<TraceStage, string> = {
  graph: 'understanding',
  'claim-linking': 'claim-linking',
  'ambiguity-agent': 'ambiguity-agent',
};

/** Tag for a message whose source kind is not known. */
const UNKNOWN_SOURCE_KIND_TAG = 'unknown-source';

/** One raw message a run works on. */
export interface TracedMessage {
  rawMessageId: string;
  sourceId: string;
  sourceKind: SourceType | null;
}

/**
 * Who a run belongs to: its stage and the message(s) it works on. A batched
 * LLM call answers several messages at once and lists all of them.
 */
export interface UnderstandingTrace {
  stage: TraceStage;
  messages: readonly TracedMessage[];
}

export interface TraceRunInput extends UnderstandingTrace {
  prompt?: { id: string; version: number };
  model?: { provider: string; model: string };
  batch?: { batchId: string; batchSize: number };
}

/** The tracing part of a LangChain `RunnableConfig`. */
export interface TraceRunConfig {
  runName: string;
  tags: string[];
  metadata: Record<string, string | number | string[]>;
}

/**
 * Builds `runName`, `tags` and `metadata` for every LangChain run the
 * pipeline starts (graph invocation, provider call, agent run), so a trace
 * can be found by message, source kind, stage, prompt version or model.
 *
 * - `runName`: `understanding` for the graph, otherwise the stage; a call for
 *   several messages gets a `-batch` suffix.
 * - `tags`: `understanding`, the lower-cased source kind of each message
 *   (`telegram`, `http_api`, ... or `unknown-source`), then the stage.
 * - `metadata`: one message gives `rawMessageId`, `sourceId`, `sourceKind`;
 *   several messages give `rawMessageIds`, `sourceIds` (distinct) and
 *   `sourceKinds` (distinct) instead. Then `promptId` / `promptVersion`,
 *   `provider` / `model` and `batchId` / `batchSize` when known.
 *
 * LangChain passes the tags and metadata of a run on to its child runs, so
 * the chat model run inside a graph node carries the graph's as well.
 */
export function traceRunConfig(input: TraceRunInput): TraceRunConfig {
  const { stage, messages } = input;
  if (messages.length === 0) {
    throw new Error(`trace of stage ${stage} names no message`);
  }
  const kinds = distinct(messages.map((message) => sourceKindTag(message)));
  const metadata: TraceRunConfig['metadata'] =
    messages.length === 1
      ? {
          rawMessageId: messages[0].rawMessageId,
          sourceId: messages[0].sourceId,
          sourceKind: kinds[0],
        }
      : {
          rawMessageIds: messages.map((message) => message.rawMessageId),
          sourceIds: distinct(messages.map((message) => message.sourceId)),
          sourceKinds: kinds,
        };
  if (input.prompt) {
    metadata.promptId = input.prompt.id;
    metadata.promptVersion = input.prompt.version;
  }
  if (input.model) {
    metadata.provider = input.model.provider;
    metadata.model = input.model.model;
  }
  if (input.batch) {
    metadata.batchId = input.batch.batchId;
    metadata.batchSize = input.batch.batchSize;
  }
  return {
    runName:
      messages.length === 1 ? RUN_NAMES[stage] : `${RUN_NAMES[stage]}-batch`,
    tags: distinct([UNDERSTANDING_TRACE_TAG, ...kinds, stage]),
    metadata,
  };
}

/** The message of a pipeline state, as a run names it. */
export function tracedMessageOf(state: ProcessingState): TracedMessage {
  return {
    rawMessageId: state.message.raw.id,
    sourceId: state.message.raw.sourceId,
    sourceKind: state.message.sourceType,
  };
}

/** One trace for a batched call: the stage of the first, every message. */
export function batchTrace(
  traces: readonly UnderstandingTrace[],
): UnderstandingTrace {
  if (traces.length === 0) {
    throw new Error('a batch trace needs at least one request');
  }
  return {
    stage: traces[0].stage,
    messages: traces.flatMap((trace) => trace.messages),
  };
}

function sourceKindTag(message: TracedMessage): string {
  return message.sourceKind?.toLowerCase() ?? UNKNOWN_SOURCE_KIND_TAG;
}

function distinct(values: string[]): string[] {
  return [...new Set(values)];
}
