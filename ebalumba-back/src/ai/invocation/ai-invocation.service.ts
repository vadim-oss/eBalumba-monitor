import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { ZodTypeAny } from 'zod';
import { AppConfig } from '../../common/config/app-config.service';
import { AiModelFactory } from '../factories/ai-model.factory';
import { AiBudgetService } from '../budget/ai-budget.service';
import { AiCacheService } from '../cache/ai-cache.service';
import { LlmCallLogger } from '../logging/llm-call.logger';
import { redactSensitive } from '../../common/logging/redact-sensitive';
import { serializeError } from '../../common/logging/error-serialize';
import { stableSerialize } from '../../common/logging/stable-serialize';
import type { PromptDefinition } from '../prompts/prompt-definition';
import type {
  AiModelProvider,
  ChatMessage,
} from '../interfaces/ai-model.provider';
import type { CachedStructuredPayload } from '../cache/ai-cache.service';
import type {
  AiInvocationResult,
  AiInvokeParams,
  PreparedInvocation,
} from './ai-invocation.types';
import {
  asZodSchema,
  isAnsweredBy,
  cacheHitLogInput,
  cachedInvocationResult,
  callLogFields,
  evidenceOf,
  isStaleError,
  messageContentToText,
  messageTypeToRole,
  parseInvocationPayload,
  providerRequestOf,
} from './ai-invocation.helpers';
import { AiInvalidOutputError } from '../providers/ai-provider.errors';

export type {
  AiInvocationResult,
  AiInvokeParams,
  LlmBatchLogFields,
} from './ai-invocation.types';

/**
 * One structured LLM call: cache, primary provider, validation, fallback.
 * The fallback is ours, not LangChain's `withFallbacks()`, because it must be
 * budget-aware: it runs only while its own per-minute/per-day budget has room
 * (`AiBudgetService.tryAcquireFallback`), never for a stale message, and also
 * when the primary budget is exhausted; `withFallbacks()` retries any error,
 * unmetered. Each attempt is accounted per real provider (own `llmCallId`,
 * provider/model in the call log, own timeout); when both fail the caller
 * sees the primary error. Cache rule: only primary answers are cached, under
 * the primary provider and model key that every read builds; a fallback
 * answer is returned but never cached.
 */
@Injectable()
export class AiInvocationService {
  private readonly logger = new Logger(AiInvocationService.name);

  constructor(
    private readonly models: AiModelFactory,
    private readonly appConfig: AppConfig,
    private readonly cache: AiCacheService,
    private readonly llmLogger: LlmCallLogger,
    private readonly budget: AiBudgetService,
  ) {}

  /** The one cache-read path (a hit is call-logged); `invoke` never reads. */
  async tryCache<TInput, TOutput>(
    params: AiInvokeParams<TInput, TOutput>,
  ): Promise<AiInvocationResult<TOutput> | null> {
    if (!this.appConfig.ai.cachingEnabled()) {
      return null;
    }
    const llmCallId = randomUUID();
    const startedAt = Date.now();
    const prepared = await this.prepare(params);
    const cached = await this.readCache(
      prepared.cacheKey,
      prepared.parseSchema,
    );
    if (!cached) {
      return null;
    }
    params.usage?.recordCacheHit();
    this.llmLogger.log(
      cacheHitLogInput(
        prepared,
        params,
        llmCallId,
        Date.now() - startedAt,
        cached,
      ),
    );
    return cachedInvocationResult<TOutput>(cached, prepared, llmCallId);
  }

  /**
   * Caches one batch item under the key of a single call for the same prompt
   * and input when the primary answered the batch (see the cache rule).
   * Never rejects: the item is delivered, so a failure is only logged.
   */
  async writeItemCache<TInput, TOutput>(
    params: AiInvokeParams<TInput, TOutput>,
    payload: CachedStructuredPayload,
    answeredBy: { provider: string; model: string },
  ): Promise<void> {
    try {
      const prepared = await this.prepare(params);
      if (!isAnsweredBy(prepared, answeredBy)) {
        return;
      }
      await this.writeCache(prepared, payload);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_cache_write_skipped',
          promptId: params.prompt.id,
          error: redactSensitive(serializeError(error)),
        }),
      );
    }
  }

  /** Primary provider, fallback on failure; callers ask `tryCache` first. */
  async invoke<TInput, TOutput>(
    params: AiInvokeParams<TInput, TOutput>,
  ): Promise<AiInvocationResult<TOutput>> {
    const llmCallId = randomUUID();
    const prepared = await this.prepare(params);
    const startedAt = Date.now();
    try {
      return await this.generate(params, prepared, llmCallId, startedAt);
    } catch (error) {
      return this.invokeFallback(params, error);
    }
  }

  /**
   * Asks the fallback provider after the primary gave no answer (error,
   * timeout, invalid answer, our own primary budget). The primary error is
   * rethrown when there is no fallback, its budget is used up or it fails.
   */
  async invokeFallback<TInput, TOutput>(
    params: AiInvokeParams<TInput, TOutput>,
    primaryError: unknown,
  ): Promise<AiInvocationResult<TOutput>> {
    const fallback = this.models.getFallback();
    if (!fallback || isStaleError(primaryError)) {
      throw primaryError;
    }
    const warn = (event: string, fallbackError?: unknown) =>
      this.logger.warn(
        JSON.stringify({
          event,
          provider: fallback.name,
          model: fallback.model,
          promptId: params.prompt.id,
          primaryError: redactSensitive(serializeError(primaryError)),
          ...(fallbackError === undefined
            ? {}
            : {
                fallbackError: redactSensitive(serializeError(fallbackError)),
              }),
        }),
      );
    if (!this.budget.tryAcquireFallback()) {
      warn('ai_fallback_budget_exceeded');
      throw primaryError;
    }
    params.usage?.recordFallback();
    const prepared = await this.prepare(params, fallback);
    try {
      const result = await this.generate(
        { ...params, skipCacheWrite: true },
        prepared,
        randomUUID(),
        Date.now(),
      );
      warn('ai_fallback_used');
      return result;
    } catch (fallbackError) {
      warn('ai_fallback_failed', fallbackError);
      throw primaryError;
    }
  }

  private async generate<TInput, TOutput>(
    params: AiInvokeParams<TInput, TOutput>,
    prepared: PreparedInvocation,
    llmCallId: string,
    startedAt: number,
  ): Promise<AiInvocationResult<TOutput>> {
    const cachingEnabled = this.appConfig.ai.cachingEnabled();
    params.usage?.recordCall();
    try {
      const llmStartedAt = Date.now();
      const result = await prepared.provider.generateStructured<TOutput>(
        providerRequestOf(params, prepared),
      );
      const llmDurationMs = Date.now() - llmStartedAt;
      const parsed = parseInvocationPayload(result.data, prepared.parseSchema);
      if (!parsed.success) {
        throw new AiInvalidOutputError(
          `${prepared.provider.name} returned invalid structured output (model=${prepared.model})`,
        );
      }
      const durationMs = Date.now() - startedAt;
      this.llmLogger.log({
        ...callLogFields(prepared, params, llmCallId, durationMs),
        cacheHit: false,
        cacheStatus: cachingEnabled ? 'miss' : 'disabled',
        success: true,
        parsed: parsed.data,
        evidence: evidenceOf(parsed.data),
        thinkingSummary: result.thinkingSummary,
        rawMessage: result.rawMessage,
        finishReason: result.finishReason,
        usage: result.usage,
        llmDurationMs,
      });
      if (!params.skipCacheWrite) {
        await this.writeCache(prepared, {
          data: parsed.data,
          thinkingSummary: result.thinkingSummary,
          usage: result.usage,
          finishReason: result.finishReason,
        });
      }
      return {
        data: parsed.data as TOutput,
        thinkingSummary: result.thinkingSummary,
        usage: result.usage,
        finishReason: result.finishReason,
        rawMessage: result.rawMessage,
        cacheHit: false,
        llmCallId,
        provider: prepared.provider.name,
        model: prepared.model,
      };
    } catch (error) {
      this.llmLogger.log({
        ...callLogFields(prepared, params, llmCallId, Date.now() - startedAt),
        cacheHit: false,
        cacheStatus: cachingEnabled ? 'miss' : 'disabled',
        success: false,
        error,
      });
      throw error;
    }
  }

  private async prepare<TInput, TOutput>(
    params: AiInvokeParams<TInput, TOutput>,
    fallback?: AiModelProvider,
  ): Promise<PreparedInvocation> {
    const provider = fallback ?? this.models.getPrimary();
    const model = provider.model;
    const includeEvidence = this.appConfig.ai.includeEvidenceInResponse();
    const thinkingSummaries = this.appConfig.ai.includeThinkingSummaries();
    const timeoutMs = fallback
      ? this.appConfig.ai.fallbackTimeoutMs()
      : this.appConfig.ai.timeoutMs();
    const promptSchema = includeEvidence
      ? params.prompt.responseSchema
      : (params.prompt.responseSchemaWithoutEvidence ??
        params.prompt.responseSchema);
    const schema = params.schemaOverride ?? promptSchema;
    // The model schema when it is Zod; a JSON Schema override (batch calls)
    // is accepted through the prompt's response schema, the batch envelope.
    const parseSchema = asZodSchema(schema) ?? promptSchema;
    const generationParameters = { thinkingSummaries, includeEvidence };
    const messages = await this.formatMessages(params.prompt, params.input);
    const cacheParts = {
      provider: provider.name,
      model,
      promptId: params.prompt.id,
      promptVersion: params.prompt.version,
      schemaVersion: `${params.prompt.schemaVersion}:${
        includeEvidence ? 'evidence' : 'no-evidence'
      }`,
      normalizedText: params.normalizedText,
      relevantContext: params.input,
      generationParameters: { thinkingSummaries },
    };
    return {
      provider,
      model,
      schema,
      parseSchema,
      messages,
      timeoutMs,
      thinkingSummaries,
      generationParameters,
      cacheKey: this.cache.buildKey(cacheParts),
    };
  }

  private async formatMessages<TInput, TOutput>(
    prompt: PromptDefinition<TInput, TOutput>,
    input: TInput,
  ): Promise<ChatMessage[]> {
    const formatted = await prompt.template.formatMessages({
      humanJson: stableSerialize(input),
    });
    return formatted.map((message) => ({
      role: messageTypeToRole(message),
      content: messageContentToText(message),
    }));
  }

  private async readCache(
    cacheKey: string,
    schema: ZodTypeAny,
  ): Promise<CachedStructuredPayload | null> {
    if (!this.appConfig.ai.cachingEnabled()) {
      return null;
    }
    try {
      const raw = await this.cache.get(cacheKey);
      if (!raw) {
        return null;
      }
      const payload = JSON.parse(raw) as CachedStructuredPayload;
      const parsed = schema.safeParse(payload.data);
      if (!parsed.success) {
        await this.dropCacheEntry(cacheKey);
        return null;
      }
      return {
        ...payload,
        data: parsed.data,
      };
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_cache_read_skipped',
          error: redactSensitive(serializeError(error)),
        }),
      );
      await this.dropCacheEntry(cacheKey);
      return null;
    }
  }

  /** Removes an unusable entry; a failed delete is logged, not thrown. */
  private async dropCacheEntry(cacheKey: string): Promise<void> {
    try {
      await this.cache.del(cacheKey);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_cache_delete_failed',
          error: redactSensitive(serializeError(error)),
        }),
      );
    }
  }

  private async writeCache(
    prepared: PreparedInvocation,
    payload: CachedStructuredPayload,
  ): Promise<void> {
    const { cacheKey } = prepared;
    if (!this.appConfig.ai.cachingEnabled()) {
      return;
    }
    try {
      await this.cache.set(cacheKey, JSON.stringify(payload));
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'ai_cache_write_skipped',
          error: redactSensitive(serializeError(error)),
        }),
      );
    }
  }
}
