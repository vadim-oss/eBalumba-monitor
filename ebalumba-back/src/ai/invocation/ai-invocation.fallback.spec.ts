import { Logger } from '@nestjs/common';
import { TEST_TRACE } from '../testing/trace-capture';
import { AiInvocationService } from './ai-invocation.service';
import { LlmCallUsage } from './llm-call-usage';
import { ambiguityResolutionPrompt } from '../prompts/ambiguity-resolution.prompt';
import { AppConfig } from '../../common/config/app-config.service';
import { AiCacheService } from '../cache/ai-cache.service';
import { LlmCallLogger } from '../logging/llm-call.logger';
import { AiModelFactory } from '../factories/ai-model.factory';
import { AiBudgetService } from '../budget/ai-budget.service';
import { buildAmbiguityInput } from '../agents/ambiguity-resolver.input';
import {
  AiProviderTimeoutError,
  StaleMessageError,
} from '../providers/ai-provider.errors';
import type {
  StructuredGenerationRequest,
  StructuredGenerationResult,
} from '../interfaces/ai-model.provider';

const REGION_ID = 'ec4ac1d2-9173-4ff1-8232-f384d2ad2526';
const INPUT = buildAmbiguityInput(
  'Riverton (Southport state) storm cell warning',
  null,
  { stateNames: ['Southport'], districtNames: [] },
  [
    {
      aliasId: 'a1',
      phrase: 'riverton',
      kind: 'SETTLEMENT',
      regionId: REGION_ID,
      regionCode: 'RIVERTON',
      regionName: 'Riverton',
      stateName: 'Southport',
      districtName: 'riverton district',
    },
  ],
);

function answer(): StructuredGenerationResult<unknown> {
  return {
    data: {
      decision: 'selected',
      regionId: REGION_ID,
      evidence: 'Southport state mentioned.',
    },
    thinkingSummary: null,
    usage: null,
    finishReason: 'completed',
    rawMessage: null,
  };
}

function createService(input: {
  primary: jest.Mock;
  fallback?: jest.Mock | null;
  fallbackAllowed?: boolean;
  cachingEnabled?: boolean;
}) {
  const cache = {
    buildKey: jest.fn((parts: unknown) => JSON.stringify(parts)),
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
  };
  const fallback = input.fallback ?? null;
  const tryAcquireFallback = jest.fn(() => input.fallbackAllowed ?? true);
  const service = new AiInvocationService(
    {
      getPrimary: () => ({
        name: 'gemini',
        model: 'gemini-3.1-flash-lite',
        generateStructured: input.primary,
      }),
      getFallback: () =>
        fallback
          ? {
              name: 'openai',
              model: 'gpt-5-mini',
              generateStructured: fallback,
            }
          : null,
    } as unknown as AiModelFactory,
    {
      ai: {
        model: () => 'gemini-3.1-flash-lite',
        timeoutMs: () => 3000,
        fallbackTimeoutMs: () => 20_000,
        cachingEnabled: () => input.cachingEnabled ?? false,
        includeEvidenceInResponse: () => true,
        includeThinkingSummaries: () => 'none',
        llmResponsesLoggingEnabled: () => false,
      },
    } as unknown as AppConfig,
    cache as unknown as AiCacheService,
    { log: jest.fn() } as unknown as LlmCallLogger,
    { tryAcquireFallback } as unknown as AiBudgetService,
  );
  return { service, tryAcquireFallback, cache };
}

const PARAMS = {
  trace: TEST_TRACE,
  prompt: ambiguityResolutionPrompt,
  input: INPUT,
  normalizedText: 'riverton',
};

describe('AiInvocationService primary → fallback provider', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('asks the fallback when the primary fails and records who answered', async () => {
    const primary = jest.fn(async () => {
      throw new AiProviderTimeoutError('gemini', 'gemini-3.1-flash-lite', 3000);
    });
    const fallback = jest.fn(
      async (_request: StructuredGenerationRequest<unknown>) => answer(),
    );
    const { service } = createService({ primary, fallback });
    const usage = new LlmCallUsage();

    const result = await service.invoke({ ...PARAMS, usage });

    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(usage).toMatchObject({ calls: 2, fallbackUses: 1, cacheHits: 0 });
    expect(fallback.mock.calls[0]?.[0]).toMatchObject({ timeoutMs: 20_000 });
    expect(result).toMatchObject({ provider: 'openai', model: 'gpt-5-mini' });
    expect(fallback.mock.calls[0]?.[0].runConfig.metadata).toMatchObject({
      rawMessageId: 'raw-1',
      provider: 'openai',
      model: 'gpt-5-mini',
    });
  });

  it('caches the primary answer under the primary key', async () => {
    const primary = jest.fn(async () => answer());
    const { service, cache } = createService({
      primary,
      cachingEnabled: true,
    });

    await service.invoke(PARAMS);

    expect(cache.set).toHaveBeenCalledTimes(1);
    const [key] = cache.set.mock.calls[0] as unknown as [string];
    expect(JSON.parse(key)).toMatchObject({
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
    });
  });

  it('returns a fallback answer without caching it', async () => {
    const primary = jest.fn(async () => {
      throw new AiProviderTimeoutError('gemini', 'gemini-3.1-flash-lite', 3000);
    });
    const fallback = jest.fn(async () => answer());
    const { service, cache } = createService({
      primary,
      fallback,
      cachingEnabled: true,
    });

    const result = await service.invoke(PARAMS);

    expect(result).toMatchObject({ provider: 'openai', model: 'gpt-5-mini' });
    // invoke() never reads the cache (callers ask tryCache first).
    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('caches a batch item only when the primary answered the batch', async () => {
    const { service, cache } = createService({
      primary: jest.fn(),
      cachingEnabled: true,
    });
    const payload = {
      data: answer().data,
      thinkingSummary: null,
      usage: null,
      finishReason: 'completed',
    };

    await service.writeItemCache(PARAMS, payload, {
      provider: 'openai',
      model: 'gpt-5-mini',
    });
    expect(cache.set).not.toHaveBeenCalled();

    await service.writeItemCache(PARAMS, payload, {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
    });
    expect(cache.set).toHaveBeenCalledTimes(1);
  });

  it('asks the fallback when the primary answers outside the schema', async () => {
    const primary = jest.fn(async () => ({ ...answer(), data: { bad: true } }));
    const fallback = jest.fn(async () => answer());
    const { service } = createService({ primary, fallback });

    await expect(service.invoke(PARAMS)).resolves.toMatchObject({
      provider: 'openai',
    });
  });

  it('does not call the fallback when the primary answers', async () => {
    const primary = jest.fn(async () => answer());
    const fallback = jest.fn(async () => answer());
    const { service } = createService({ primary, fallback });

    await expect(service.invoke(PARAMS)).resolves.toMatchObject({
      provider: 'gemini',
    });
    expect(fallback).not.toHaveBeenCalled();
  });

  it('rethrows the primary error when the fallback fails too, has no budget or is not configured', async () => {
    const geminiError = new Error('503 Service Unavailable');
    const primary = jest.fn(async () => {
      throw geminiError;
    });

    const failing = createService({
      primary,
      fallback: jest.fn(async () => {
        throw new Error('OpenAI responses failed: HTTP 500');
      }),
    });
    await expect(failing.service.invoke(PARAMS)).rejects.toBe(geminiError);

    const overBudget = createService({
      primary,
      fallback: jest.fn(async () => answer()),
      fallbackAllowed: false,
    });
    await expect(overBudget.service.invoke(PARAMS)).rejects.toBe(geminiError);

    const none = createService({ primary, fallback: null });
    await expect(none.service.invoke(PARAMS)).rejects.toBe(geminiError);
  });

  it('never sends a stale message to the fallback', async () => {
    const fallback = jest.fn(async () => answer());
    const { service, tryAcquireFallback } = createService({
      primary: jest.fn(),
      fallback,
    });

    await expect(
      service.invokeFallback(PARAMS, new StaleMessageError()),
    ).rejects.toBeInstanceOf(StaleMessageError);
    expect(fallback).not.toHaveBeenCalled();
    expect(tryAcquireFallback).not.toHaveBeenCalled();
  });
});
