import { randomUUID } from 'crypto';
import { LlmCallUsage } from './llm-call-usage';
import { TEST_TRACE } from '../testing/trace-capture';
import { AiInvocationService } from './ai-invocation.service';
import {
  ambiguityResolutionPrompt,
  AMBIGUITY_RESOLUTION_PROMPT_VERSION,
} from '../prompts/ambiguity-resolution.prompt';
import { AmbiguityAgentResponseSchema } from '../schemas/ambiguity-resolution.schema';
import { AppConfig } from '../../common/config/app-config.service';
import {
  AiCacheService,
  type AiCacheKeyParts,
} from '../cache/ai-cache.service';
import { LlmCallLogger } from '../logging/llm-call.logger';
import { AiModelFactory } from '../factories/ai-model.factory';
import type {
  StructuredGenerationRequest,
  StructuredGenerationResult,
} from '../interfaces/ai-model.provider';
import { buildAmbiguityInput } from '../agents/ambiguity-resolver.input';
import { claimLinkingPrompt } from '../prompts/claim-linking.prompt';
import type { AiBudgetService } from '../budget/ai-budget.service';
import { Logger } from '@nestjs/common';
import { AiInvalidOutputError } from '../providers/ai-provider.errors';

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

function llmResult(
  overrides: Partial<StructuredGenerationResult<unknown>> = {},
): StructuredGenerationResult<unknown> {
  return {
    data: {
      decision: 'selected',
      regionId: REGION_ID,
      evidence: 'Southport state mentioned.',
    },
    thinkingSummary: null,
    usage: {
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      reasoningTokens: null,
    },
    finishReason: 'STOP',
    rawMessage: { content: 'raw', thoughtSignature: 'secret-sig' },
    ...overrides,
  };
}

function createConfig(overrides: Record<string, unknown> = {}): AppConfig {
  return {
    ai: {
      model: () => 'gemini-3.1-flash-lite',
      timeoutMs: () => 3000,
      cachingEnabled: () => false,
      includeEvidenceInResponse: () => true,
      includeThinkingSummaries: () => 'auto',
      llmResponsesLoggingEnabled: () => false,
      ...overrides,
    },
  } as unknown as AppConfig;
}

interface CacheMocks {
  buildKey: jest.Mock<string, [AiCacheKeyParts]>;
  get: jest.Mock;
  set: jest.Mock;
  del: jest.Mock;
}

function createService(input: {
  generateStructured?: jest.Mock;
  cache?: Partial<CacheMocks>;
  config?: AppConfig;
  logger?: Partial<LlmCallLogger>;
}): {
  service: AiInvocationService;
  generateStructured: jest.Mock;
  cache: CacheMocks;
  log: jest.Mock;
} {
  const generateStructured =
    input.generateStructured ?? jest.fn(async () => llmResult());
  const cache: CacheMocks = {
    buildKey: jest.fn((parts: AiCacheKeyParts) => JSON.stringify(parts)),
    get: jest.fn(async () => null),
    set: jest.fn(async () => undefined),
    del: jest.fn(async () => undefined),
    ...input.cache,
  };
  const log = jest.fn();
  const service = new AiInvocationService(
    {
      getPrimary: () => ({
        name: 'gemini',
        model: 'gemini-3.1-flash-lite',
        generateStructured,
      }),
      getFallback: () => null,
    } as unknown as AiModelFactory,
    input.config ?? createConfig(),
    cache as unknown as AiCacheService,
    { log } as unknown as LlmCallLogger,
    { tryAcquireFallback: () => false } as unknown as AiBudgetService,
  );
  return { service, generateStructured, cache, log };
}

describe('AiInvocationService', () => {
  it('does not touch Redis when caching is disabled', async () => {
    const { service, cache, generateStructured } = createService({});
    await service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
    });
    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
    expect(generateStructured).toHaveBeenCalledTimes(1);
  });

  it('hands the provider the run name, tags and metadata of the call', async () => {
    const { service, generateStructured } = createService({});
    await service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
      batch: {
        batchId: 'batch-1',
        batchSize: 1,
        requestIds: ['request-1'],
        queueWaitMs: 0,
      },
    });
    const request = (
      generateStructured.mock.calls[0] as [StructuredGenerationRequest<unknown>]
    )[0];
    expect(request.runConfig).toEqual({
      runName: 'claim-linking',
      tags: ['understanding', 'http_api', 'claim-linking'],
      metadata: {
        rawMessageId: 'raw-1',
        sourceId: 'source-1',
        sourceKind: 'http_api',
        promptId: 'ambiguity-resolution',
        promptVersion: AMBIGUITY_RESOLUTION_PROMPT_VERSION,
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite',
        batchId: 'batch-1',
        batchSize: 1,
      },
    });
  });

  it('returns a cache hit without calling the LLM', async () => {
    const cached = llmResult({ thinkingSummary: 'cached thought' });
    const { service, generateStructured, log } = createService({
      config: createConfig({ cachingEnabled: () => true }),
      cache: {
        get: jest.fn(async () =>
          JSON.stringify({
            data: cached.data,
            thinkingSummary: cached.thinkingSummary,
            usage: cached.usage,
            finishReason: cached.finishReason,
          }),
        ),
      },
    });
    const usage = new LlmCallUsage();
    const result = await service.tryCache({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
      usage,
    });
    expect(result?.cacheHit).toBe(true);
    expect(usage).toMatchObject({ cacheHits: 1, calls: 0 });
    expect(result?.thinkingSummary).toBe('cached thought');
    expect(generateStructured).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        cacheHit: true,
        cacheStatus: 'hit',
        success: true,
        llmCallId: result?.llmCallId,
      }),
    );
  });

  it('changes the cache key when the prompt version changes', async () => {
    const { service, cache } = createService({
      config: createConfig({ cachingEnabled: () => true }),
    });
    await service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
    });
    await service.invoke({
      trace: TEST_TRACE,
      prompt: { ...ambiguityResolutionPrompt, version: 99 },
      input: INPUT,
      normalizedText: 'riverton',
    });
    const keys = cache.buildKey.mock.calls.map((call) => call[0].promptVersion);
    expect(keys).toEqual([AMBIGUITY_RESOLUTION_PROMPT_VERSION, 99]);
  });

  it('changes the cache key when candidates change', async () => {
    const { service, cache } = createService({
      config: createConfig({ cachingEnabled: () => true }),
    });
    await service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
    });
    await service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: {
        ...INPUT,
        candidates: [{ ...INPUT.candidates[0], regionId: randomUUID() }],
      },
      normalizedText: 'riverton',
    });
    expect(cache.buildKey.mock.calls[0][0]).not.toEqual(
      cache.buildKey.mock.calls[1][0],
    );
  });

  it('treats corrupt cached JSON as a miss and drops it', async () => {
    const { service, generateStructured, cache } = createService({
      config: createConfig({ cachingEnabled: () => true }),
      cache: {
        get: jest.fn(async () => '{not-json'),
      },
    });
    await expect(
      service.tryCache({
        trace: TEST_TRACE,
        prompt: ambiguityResolutionPrompt,
        input: INPUT,
        normalizedText: 'riverton',
      }),
    ).resolves.toBeNull();
    expect(generateStructured).not.toHaveBeenCalled();
    expect(cache.del).toHaveBeenCalled();
  });

  it('treats cached data failing the current schema as a miss and drops it', async () => {
    const { service, generateStructured, cache } = createService({
      config: createConfig({ cachingEnabled: () => true }),
      cache: {
        get: jest.fn(async () =>
          JSON.stringify({
            data: { decision: 'selected' },
            thinkingSummary: null,
            usage: null,
            finishReason: 'STOP',
          }),
        ),
      },
    });
    await expect(
      service.tryCache({
        trace: TEST_TRACE,
        prompt: ambiguityResolutionPrompt,
        input: INPUT,
        normalizedText: 'riverton',
      }),
    ).resolves.toBeNull();
    expect(generateStructured).not.toHaveBeenCalled();
    expect(cache.del).toHaveBeenCalled();
  });

  it('rejects a malformed structured response', async () => {
    const { service } = createService({
      generateStructured: jest.fn(async () =>
        llmResult({ data: { decision: 'nope' } }),
      ),
    });
    const call = service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
    });
    await expect(call).rejects.toThrow(/invalid structured output/);
    await expect(call).rejects.toBeInstanceOf(AiInvalidOutputError);
  });

  it('sends the no-evidence response schema when evidence is disabled', async () => {
    const claimLinkingAnswer = () =>
      jest.fn(async () =>
        llmResult({
          data: {
            decision: 'NON_ACTIONABLE',
            messageClass: 'SERVICE',
            decisionConfidence: 0.9,
            claims: [],
            unknownMentions: [],
            evidence: 'service notice',
          },
        }),
      );
    const withEvidence = createService({
      generateStructured: claimLinkingAnswer(),
    });
    await withEvidence.service.invoke({
      trace: TEST_TRACE,
      prompt: claimLinkingPrompt,
      input: { text: 'storm cell over riverton' } as never,
      normalizedText: 'storm cell over riverton',
    });
    const withoutEvidence = createService({
      config: createConfig({ includeEvidenceInResponse: () => false }),
      generateStructured: claimLinkingAnswer(),
    });
    await withoutEvidence.service.invoke({
      trace: TEST_TRACE,
      prompt: claimLinkingPrompt,
      input: { text: 'storm cell over riverton' } as never,
      normalizedText: 'storm cell over riverton',
    });
    const schemaOf = (generateStructured: jest.Mock) =>
      (
        generateStructured.mock.calls[0] as [
          StructuredGenerationRequest<unknown>,
        ]
      )[0].schema;
    expect(schemaOf(withEvidence.generateStructured)).toBe(
      claimLinkingPrompt.responseSchema,
    );
    expect(schemaOf(withoutEvidence.generateStructured)).toBe(
      claimLinkingPrompt.responseSchemaWithoutEvidence,
    );
  });

  it('never rejects a batch item cache write', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, cache } = createService({
      config: createConfig({ cachingEnabled: () => true }),
      cache: {
        buildKey: jest.fn<string, [AiCacheKeyParts]>(() => {
          throw new Error('key builder broke');
        }),
      },
    });
    await expect(
      service.writeItemCache(
        {
          trace: TEST_TRACE,
          prompt: ambiguityResolutionPrompt,
          input: INPUT,
          normalizedText: 'riverton',
        },
        {
          data: llmResult().data,
          thinkingSummary: null,
          usage: null,
          finishReason: 'STOP',
        },
        { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
      ),
    ).resolves.toBeUndefined();
    expect(cache.set).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ai_cache_write_skipped'),
    );
    warn.mockRestore();
  });

  it('keeps thinkingSummary null when the model omits thoughts', async () => {
    const { service } = createService({});
    const result = await service.invoke({
      trace: TEST_TRACE,
      prompt: ambiguityResolutionPrompt,
      input: INPUT,
      normalizedText: 'riverton',
    });
    expect(result.thinkingSummary).toBeNull();
    expect(result.data).toMatchObject({
      evidence: 'Southport state mentioned.',
    });
    AmbiguityAgentResponseSchema.parse(result.data);
  });
});
