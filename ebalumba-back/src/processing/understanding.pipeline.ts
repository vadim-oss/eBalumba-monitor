import { Inject, Injectable, Logger } from '@nestjs/common';
import type { MessageOrigin } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { Source } from '../source/entities/source.entity';
import { SourceService } from '../source/source.service';
import {
  TRACE_STAGES,
  traceRunConfig,
} from '../ai/tracing/understanding-trace';
import { UNDERSTANDING_GRAPH } from './graph/understanding-graph.provider';
import {
  UNDERSTANDING_GRAPH_LISTENER,
  UNDERSTANDING_RECURSION_LIMIT,
  type UnderstandingGraph,
  type UnderstandingGraphListener,
} from './graph/understanding.graph';
import { LlmUnavailableError, isRetryableLlmSkip } from './llm-freshness';
import type { LlmSkipReason } from './llm-skip-reason';
import { ProcessingState } from './state/processing-state';
import { DEFAULT_SOURCE_WEIGHT } from './claims/claim-confidence';

export interface UnderstandingOptions {
  /** Overrides the stored message origin for this run (BULK reprocessing). */
  origin?: MessageOrigin;
}

/**
 * Understanding pipeline: builds the initial `ProcessingState` of a raw
 * message from its source and runs it through the compiled understanding
 * graph (`graph/understanding.graph.ts`), from normalization to validation.
 * Each invocation is one LangChain run named `understanding`, tagged with the
 * source kind and carrying the raw message and source ids as metadata
 * (`traceRunConfig`), so a LangSmith trace shows one run per message with the
 * nodes and LLM calls nested under it. A node
 * skipped by its own precondition and every routing decision are logged at
 * debug level. It only reads: nothing is persisted or published here (that
 * is `DownstreamPublisher`); the only writes are to the in-memory raw
 * message: the normalized text and its hash (`normalize`) and the contract
 * audit (`auditContract`), which the facade saves with the status.
 *
 * Throws `LlmUnavailableError` when the message needed the LLM and no
 * provider answered, so the caller can retry it instead of storing a silent
 * DETERMINISTIC / UNRESOLVED result.
 */
@Injectable()
export class UnderstandingPipeline {
  private readonly logger = new Logger(UnderstandingPipeline.name);

  constructor(
    @Inject(UNDERSTANDING_GRAPH)
    private readonly graph: UnderstandingGraph,
    private readonly sources: SourceService,
  ) {}

  async run(
    rawMessage: RawMessage,
    options: UnderstandingOptions = {},
  ): Promise<ProcessingState> {
    const source = await this.sources.findById(rawMessage.sourceId);
    const { state } = await this.graph.invoke(
      { state: initialState(rawMessage, source, options) },
      {
        ...traceRunConfig({
          stage: TRACE_STAGES.graph,
          messages: [
            {
              rawMessageId: rawMessage.id,
              sourceId: rawMessage.sourceId,
              sourceKind: source?.type ?? null,
            },
          ],
        }),
        recursionLimit: UNDERSTANDING_RECURSION_LIMIT,
        configurable: { [UNDERSTANDING_GRAPH_LISTENER]: this.debugListener() },
      },
    );
    if (isRetryableLlmSkip(state.llm.skipReason) && !state.llm.used) {
      throw new LlmUnavailableError(
        state.llm.skipReason as LlmSkipReason,
        state,
      );
    }
    return state;
  }

  private debugListener(): UnderstandingGraphListener {
    return {
      nodeSkipped: ({ node, reason, state }) =>
        this.logger.debug(
          JSON.stringify({
            event: 'pipeline_node_skipped',
            node,
            reason,
            rawMessageId: state.message.raw.id,
          }),
        ),
      routed: ({ from, route, state }) =>
        this.logger.debug(
          JSON.stringify({
            event: 'pipeline_route',
            from,
            route,
            rawMessageId: state.message.raw.id,
          }),
        ),
    };
  }
}

function initialState(
  rawMessage: RawMessage,
  source: Source | null,
  options: UnderstandingOptions,
): ProcessingState {
  const state = new ProcessingState(rawMessage);
  if (options.origin) {
    state.message.origin = options.origin;
  }
  state.message.source = source;
  state.message.sourceWeight = source?.trustWeight ?? DEFAULT_SOURCE_WEIGHT;
  state.message.defaultRegionId = source?.defaultRegionId ?? null;
  state.message.sourceIsOfficial = source?.isOfficial === true;
  state.message.sourceType = source?.type ?? null;
  return state;
}
