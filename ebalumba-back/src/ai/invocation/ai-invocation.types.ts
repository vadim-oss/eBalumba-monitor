import type { ZodTypeAny } from 'zod';
import type { AiBudgetRequest } from '../budget/ai-budget.service';
import type { PromptDefinition } from '../prompts/prompt-definition';
import type { UnderstandingTrace } from '../tracing/understanding-trace';
import type { LlmCallUsage } from './llm-call-usage';
import type {
  AiModelProvider,
  ChatMessage,
  StructuredGenerationResult,
} from '../interfaces/ai-model.provider';

export type AiInvocationResult<T> = StructuredGenerationResult<T> & {
  cacheHit: boolean;
  llmCallId: string;
  /** Provider and model that answered (the fallback may answer). */
  provider: string;
  model: string;
};

export interface LlmBatchLogFields {
  batchId: string;
  batchSize: number;
  requestIds: string[];
  queueWaitMs: number;
}

export interface AiInvokeParams<TInput, TOutput> {
  prompt: PromptDefinition<TInput, TOutput>;
  input: TInput;
  normalizedText: string;
  sourceId?: string;
  /**
   * Stage and message(s) of the call, for the run name, tags and metadata of
   * the provider run (`traceRunConfig`). A batched call lists every message.
   */
  trace: UnderstandingTrace;
  skipCacheWrite?: boolean;
  batch?: LlmBatchLogFields;
  /**
   * Schema sent to the model provider. Defaults to the prompt response schema.
   * Batch calls pass a JSON Schema object so the provider receives the item shape
   * without a single Zod parse of every sibling result.
   */
  schemaOverride?: unknown;
  /** Origin and freshness of the message, for the call budget. */
  budget?: Omit<AiBudgetRequest, 'sourceId'>;
  /** Collects the calls, cache hits, budget waits and fallbacks of this request. */
  usage?: LlmCallUsage;
}

export interface PreparedInvocation {
  provider: AiModelProvider;
  model: string;
  schema: unknown;
  parseSchema: ZodTypeAny;
  messages: ChatMessage[];
  timeoutMs: number;
  thinkingSummaries: 'auto' | 'none';
  generationParameters: unknown;
  cacheKey: string;
}
