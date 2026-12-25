import { BaseCallbackHandler } from '@langchain/core/callbacks/base';
import { SourceType } from '../../common/enums';
import type { UnderstandingTrace } from '../tracing/understanding-trace';

type ChainStartArgs = Parameters<
  NonNullable<BaseCallbackHandler['handleChainStart']>
>;
type ChatModelStartArgs = Parameters<
  NonNullable<BaseCallbackHandler['handleChatModelStart']>
>;

export interface CapturedRun {
  kind: 'chain' | 'chat_model';
  runName: string | undefined;
  tags: string[];
  metadata: Record<string, unknown>;
  parentRunId: string | undefined;
}

/**
 * Callback handler for specs: records the run name, tags and metadata of
 * every chain and chat model run it sees, i.e. exactly what LangChain would
 * hand to the LangSmith tracer. Handlers run synchronously, so the runs are
 * recorded by the time the awaited call returns.
 */
export class TraceCapture extends BaseCallbackHandler {
  name = 'trace_capture';
  override awaitHandlers = true;
  readonly runs: CapturedRun[] = [];

  get chatModelRuns(): CapturedRun[] {
    return this.runs.filter((run) => run.kind === 'chat_model');
  }

  get rootRuns(): CapturedRun[] {
    return this.runs.filter((run) => run.parentRunId === undefined);
  }

  /**
   * `CallbackManager` passes (chain, inputs, runId, parentRunId, tags,
   * metadata, runType, runName), which differs from the parameter names of
   * the declared interface.
   */
  override handleChainStart(...args: ChainStartArgs): void {
    const [, , , parentRunId, tags, metadata, , runName] = args as unknown[];
    this.record('chain', { parentRunId, tags, metadata, runName });
  }

  override handleChatModelStart(...args: ChatModelStartArgs): void {
    const [, , , parentRunId, , tags, metadata, runName] = args;
    this.record('chat_model', { parentRunId, tags, metadata, runName });
  }

  private record(
    kind: CapturedRun['kind'],
    run: {
      parentRunId: unknown;
      tags: unknown;
      metadata: unknown;
      runName: unknown;
    },
  ): void {
    this.runs.push({
      kind,
      runName: typeof run.runName === 'string' ? run.runName : undefined,
      tags: Array.isArray(run.tags) ? (run.tags as string[]) : [],
      metadata: (run.metadata ?? {}) as Record<string, unknown>,
      parentRunId:
        typeof run.parentRunId === 'string' ? run.parentRunId : undefined,
    });
  }
}

/** Trace of one HTTP_API message at the claim-linking stage, for specs. */
export const TEST_TRACE: UnderstandingTrace = {
  stage: 'claim-linking',
  messages: [
    {
      rawMessageId: 'raw-1',
      sourceId: 'source-1',
      sourceKind: SourceType.HTTP_API,
    },
  ],
};
