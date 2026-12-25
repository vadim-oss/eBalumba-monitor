import type { BaseMessage } from '@langchain/core/messages';
import type { ZodTypeAny } from 'zod';
import type {
  ChatMessage,
  StructuredGenerationRequest,
} from '../interfaces/ai-model.provider';
import type { CachedStructuredPayload } from '../cache/ai-cache.service';
import { StaleMessageError } from '../providers/ai-provider.errors';
import { traceRunConfig } from '../tracing/understanding-trace';
import type {
  AiInvocationResult,
  AiInvokeParams,
  PreparedInvocation,
} from './ai-invocation.types';

/**
 * The provider request of one call (primary or fallback), with the run name,
 * tags and metadata of its LangChain run.
 */
export function providerRequestOf(
  params: AiInvokeParams<unknown, unknown>,
  prepared: PreparedInvocation,
): StructuredGenerationRequest<unknown> {
  return {
    messages: prepared.messages,
    schema: prepared.schema,
    timeoutMs: prepared.timeoutMs,
    thinkingSummaries: prepared.thinkingSummaries,
    runConfig: traceRunConfig({
      ...params.trace,
      prompt: { id: params.prompt.id, version: params.prompt.version },
      model: { provider: prepared.provider.name, model: prepared.model },
      batch: params.batch,
    }),
  };
}

export function isStaleError(error: unknown): boolean {
  return error instanceof StaleMessageError;
}

export function parseInvocationPayload(
  data: unknown,
  schema: ZodTypeAny,
): { success: true; data: unknown } | { success: false } {
  return schema.safeParse(data);
}

export function asZodSchema(value: unknown): ZodTypeAny | null {
  if (
    value &&
    typeof value === 'object' &&
    'safeParse' in value &&
    typeof (value as ZodTypeAny).safeParse === 'function'
  ) {
    return value as ZodTypeAny;
  }
  return null;
}

export function evidenceOf(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !('evidence' in data)) {
    return null;
  }
  const evidence = (data as { evidence?: unknown }).evidence;
  return typeof evidence === 'string' ? evidence : null;
}

export function messageTypeToRole(message: BaseMessage): ChatMessage['role'] {
  return message.type === 'system' ? 'system' : 'human';
}

export function messageContentToText(message: BaseMessage): string {
  const content = message.content;
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return JSON.stringify(content);
  }
  return content
    .map((part) => {
      if (typeof part === 'string') {
        return part;
      }
      if (part && typeof part === 'object' && 'text' in part) {
        return partText((part as { text?: unknown }).text);
      }
      return '';
    })
    .join('');
}

function partText(text: unknown): string {
  if (typeof text === 'string') {
    return text;
  }
  if (
    typeof text === 'number' ||
    typeof text === 'boolean' ||
    typeof text === 'bigint'
  ) {
    return String(text);
  }
  return text == null ? '' : (JSON.stringify(text) ?? '');
}

export function cachedInvocationResult<TOutput>(
  cached: CachedStructuredPayload,
  prepared: PreparedInvocation,
  llmCallId: string,
): AiInvocationResult<TOutput> {
  return {
    data: cached.data as TOutput,
    thinkingSummary: cached.thinkingSummary,
    usage: (cached.usage as AiInvocationResult<TOutput>['usage']) ?? null,
    finishReason: cached.finishReason,
    rawMessage: null,
    cacheHit: true,
    llmCallId,
    provider: prepared.provider.name,
    model: prepared.model,
  };
}

/** Fields every call-log line of one attempt shares. */
export function callLogFields(
  prepared: PreparedInvocation,
  params: AiInvokeParams<unknown, unknown>,
  llmCallId: string,
  durationMs: number,
) {
  return {
    llmCallId,
    provider: prepared.provider.name,
    model: prepared.model,
    promptId: params.prompt.id,
    promptVersion: params.prompt.version,
    messages: prepared.messages,
    responseSchema: prepared.schema,
    generationParameters: prepared.generationParameters,
    timeoutMs: prepared.timeoutMs,
    durationMs,
    cacheKey: prepared.cacheKey,
    batchId: params.batch?.batchId,
    batchSize: params.batch?.batchSize,
    requestIds: params.batch?.requestIds,
    queueWaitMs: params.batch?.queueWaitMs,
  };
}

/** The call-log line of an answer served from the AI cache. */
export function cacheHitLogInput(
  prepared: PreparedInvocation,
  params: AiInvokeParams<unknown, unknown>,
  llmCallId: string,
  durationMs: number,
  cached: CachedStructuredPayload,
) {
  return {
    ...callLogFields(prepared, params, llmCallId, durationMs),
    cacheHit: true,
    cacheStatus: 'hit' as const,
    success: true,
    parsed: cached.data,
    evidence: evidenceOf(cached.data),
    thinkingSummary: cached.thinkingSummary,
    rawMessage: null,
    finishReason: cached.finishReason,
    usage: cached.usage as AiInvocationResult<unknown>['usage'],
  };
}

/** The provider and model of `prepared` are the ones that answered. */
export function isAnsweredBy(
  prepared: PreparedInvocation,
  answeredBy: { provider: string; model: string },
): boolean {
  return (
    answeredBy.provider === prepared.provider.name &&
    answeredBy.model === prepared.model
  );
}
