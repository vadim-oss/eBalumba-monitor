import { z } from 'zod';
import { SourceType } from '../../common/enums';
import { TEST_TRACE } from '../testing/trace-capture';
import type { UnderstandingTrace } from '../tracing/understanding-trace';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { LlmBatchCoordinator } from './llm-batch.coordinator';
import { AiInvocationService } from '../invocation/ai-invocation.service';
import { AppConfig } from '../../common/config/app-config.service';
import { AiBudgetService } from '../budget/ai-budget.service';
import { AiModelFactory } from '../factories/ai-model.factory';
import { LlmCallUsage } from '../invocation/llm-call-usage';
import {
  AiBudgetExceededError,
  AiInvalidOutputError,
} from '../providers/ai-provider.errors';
import type { PromptDefinition } from '../prompts/prompt-definition';
import type {
  AiInvocationResult,
  AiInvokeParams,
} from '../invocation/ai-invocation.service';

const ItemSchema = z.object({
  value: z.string(),
});

function prompt(
  id: string,
): PromptDefinition<{ text: string }, { value: string }> {
  return {
    id,
    version: 1,
    schemaVersion: '1',
    systemPrompt: 'Choose value from trusted fields only.',
    template: ChatPromptTemplate.fromMessages([
      ['system', 'Choose value from trusted fields only.'],
      ['human', '{humanJson}'],
    ]),
    responseSchema: ItemSchema,
  };
}

function result(
  value: string,
  cacheHit = false,
): AiInvocationResult<{ value: string }> {
  return {
    data: { value },
    thinkingSummary: null,
    usage: null,
    finishReason: 'STOP',
    rawMessage: null,
    cacheHit,
    llmCallId: 'call-1',
    provider: 'gemini',
    model: 'gemini-test',
  };
}

function firstInvokeParams(
  invoke: jest.Mock,
): AiInvokeParams<unknown, unknown> {
  const calls = invoke.mock.calls as Array<[AiInvokeParams<unknown, unknown>]>;
  return calls[0][0];
}

function createCoordinator(input: {
  invoke?: jest.Mock;
  tryCache?: jest.Mock;
  writeItemCache?: jest.Mock;
  windowMs?: number;
  maxSize?: number;
  canCall?: boolean;
  includeEvidence?: boolean;
  invokeFallback?: jest.Mock;
  budgetWaitMs?: number;
}): {
  coordinator: LlmBatchCoordinator;
  invoke: jest.Mock;
  invokeFallback: jest.Mock;
  tryCache: jest.Mock;
} {
  const invoke = input.invoke ?? jest.fn();
  const tryCache = input.tryCache ?? jest.fn(async () => null);
  const invokeFallback =
    input.invokeFallback ??
    jest.fn(async (_params: unknown, error: unknown) => {
      throw error;
    });
  const coordinator = new LlmBatchCoordinator(
    {
      invoke,
      tryCache,
      writeItemCache: input.writeItemCache ?? jest.fn(async () => undefined),
      invokeFallback,
    } as unknown as AiInvocationService,
    {
      ai: {
        llmBatchWindowMs: () => input.windowMs ?? 5000,
        llmBatchMaxSize: () => input.maxSize ?? 25,
        model: () => 'gemini-test',
        includeEvidenceInResponse: () => input.includeEvidence ?? true,
      },
    } as unknown as AppConfig,
    {
      canCall: () => input.canCall ?? true,
      record: jest.fn(),
      acquire: jest.fn(async () => {
        if (!(input.canCall ?? true)) {
          throw new AiBudgetExceededError();
        }
        return input.budgetWaitMs ?? 0;
      }),
    } as unknown as AiBudgetService,
    {
      getPrimary: () => ({ name: 'gemini', model: 'gemini-test' }),
    } as unknown as AiModelFactory,
  );
  return { coordinator, invoke, tryCache, invokeFallback };
}

describe('LlmBatchCoordinator', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('batches several same-prompt requests within the window', async () => {
    jest.useFakeTimers();
    const { coordinator, invoke } = createCoordinator({
      budgetWaitMs: 1200,
      invoke: jest.fn(
        async (params: {
          input: {
            items?: Array<{ requestId: string; payload: { text: string } }>;
          };
          usage?: LlmCallUsage;
        }) => {
          const items = params.input.items ?? [];
          // What AiInvocationService records for one answered call.
          params.usage?.recordCall();
          return {
            ...result('batch'),
            data: {
              results: items.map((item) => ({
                requestId: item.requestId,
                result: { value: item.payload.text },
              })),
            },
          };
        },
      ),
    });
    const usages = [new LlmCallUsage(), new LlmCallUsage()];
    const first = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'one' },
      normalizedText: 'one',
      sourceId: 's1',
      usage: usages[0],
    });
    const second = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'two' },
      normalizedText: 'two',
      sourceId: 's2',
      usage: usages[1],
    });
    await jest.advanceTimersByTimeAsync(5000);
    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ data: { value: 'one' } }),
      expect.objectContaining({ data: { value: 'two' } }),
    ]);
    expect(invoke).toHaveBeenCalledTimes(1);
    for (const usage of usages) {
      expect(usage).toMatchObject({
        calls: 1,
        batchSize: 2,
        budgetWaits: 1,
        budgetWaitMs: 1200,
        cacheHits: 0,
        fallbackUses: 0,
      });
    }
  });

  it('records the envelope call and its fallback on every batched message', async () => {
    jest.useFakeTimers();
    const { coordinator } = createCoordinator({
      invoke: jest.fn(
        async (params: {
          input: { items: Array<{ requestId: string }> };
          usage?: LlmCallUsage;
        }) => {
          // Primary attempt failed, the fallback answered.
          params.usage?.recordCall();
          params.usage?.recordFallback();
          params.usage?.recordCall();
          return {
            ...result('batch'),
            data: {
              results: params.input.items.map((item) => ({
                requestId: item.requestId,
                result: { value: 'ok' },
              })),
            },
          };
        },
      ),
    });
    const usages = [new LlmCallUsage(), new LlmCallUsage()];
    const pending = usages.map((usage, index) =>
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: String(index) },
        normalizedText: String(index),
        usage,
      }),
    );
    await jest.advanceTimersByTimeAsync(5000);
    await Promise.all(pending);
    for (const usage of usages) {
      expect(usage).toMatchObject({ calls: 2, fallbackUses: 1, batchSize: 2 });
    }
  });

  it('hands each delivered item to the cache with the provider that answered the batch', async () => {
    jest.useFakeTimers();
    const writeItemCache = jest.fn(async () => undefined);
    const { coordinator } = createCoordinator({
      writeItemCache,
      invoke: jest.fn(
        async (params: {
          input: {
            items?: Array<{ requestId: string; payload: { text: string } }>;
          };
        }) => ({
          ...result('batch'),
          provider: 'openai',
          model: 'gpt-5-mini',
          data: {
            results: (params.input.items ?? []).map((item) => ({
              requestId: item.requestId,
              result: { value: item.payload.text },
            })),
          },
        }),
      ),
    });
    const pending = Promise.all(
      ['one', 'two'].map((text) =>
        coordinator.invoke({
          trace: TEST_TRACE,
          prompt: prompt('claim-linking'),
          input: { text },
          normalizedText: text,
        }),
      ),
    );
    await jest.advanceTimersByTimeAsync(5000);
    await pending;

    expect(writeItemCache).toHaveBeenCalledTimes(2);
    for (const call of writeItemCache.mock.calls as unknown as Array<
      [unknown, unknown, unknown]
    >) {
      expect(call[2]).toEqual({ provider: 'openai', model: 'gpt-5-mini' });
    }
  });

  it('traces a batched call with every message and a single call with its own', async () => {
    jest.useFakeTimers();
    const telegramTrace: UnderstandingTrace = {
      stage: 'claim-linking',
      messages: [
        {
          rawMessageId: 'raw-2',
          sourceId: 'source-2',
          sourceKind: SourceType.TELEGRAM,
        },
      ],
    };
    const { coordinator, invoke } = createCoordinator({
      invoke: jest.fn(
        async (params: {
          input: { items?: Array<{ requestId: string }> };
        }) => ({
          ...result('batch'),
          data: {
            results: (params.input.items ?? []).map((item) => ({
              requestId: item.requestId,
              result: { value: 'ok' },
            })),
          },
        }),
      ),
    });
    const batched = Promise.all([
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'one' },
        normalizedText: 'one',
      }),
      coordinator.invoke({
        trace: telegramTrace,
        prompt: prompt('claim-linking'),
        input: { text: 'two' },
        normalizedText: 'two',
      }),
    ]);
    await jest.advanceTimersByTimeAsync(5000);
    await batched;
    const single = coordinator.invoke({
      trace: telegramTrace,
      prompt: prompt('claim-linking'),
      input: { text: 'three' },
      normalizedText: 'three',
    });
    await jest.advanceTimersByTimeAsync(5000);
    await single;

    const calls = invoke.mock.calls as Array<
      [AiInvokeParams<unknown, unknown>]
    >;
    expect(calls).toHaveLength(2);
    expect(calls[0][0].trace).toEqual({
      stage: 'claim-linking',
      messages: [...TEST_TRACE.messages, ...telegramTrace.messages],
    });
    expect(calls[0][0].batch?.batchSize).toBe(2);
    expect(calls[1][0].trace).toEqual(telegramTrace);
  });

  it('does not mix different promptIds in one batch', async () => {
    jest.useFakeTimers();
    const { coordinator, invoke } = createCoordinator({
      invoke: jest.fn(async () => result('solo')),
    });
    const first = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'one' },
      normalizedText: 'one',
    });
    const second = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('ambiguity-resolution'),
      input: { text: 'two' },
      normalizedText: 'two',
    });
    await jest.advanceTimersByTimeAsync(5000);
    await Promise.all([first, second]);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('sends a call over the budget to the fallback instead of failing', async () => {
    const answered = {
      data: { value: 'x' },
      provider: 'openai',
      model: 'gpt-5-mini',
    };
    const { coordinator, invoke, invokeFallback } = createCoordinator({
      canCall: false,
      invokeFallback: jest.fn(async () => answered),
    });

    await expect(
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'a' },
        normalizedText: 'a',
        sourceId: 'source-1',
      }),
    ).resolves.toBe(answered);
    expect(invokeFallback).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('does not enqueue cache hits', async () => {
    const { coordinator, invoke } = createCoordinator({
      tryCache: jest.fn(async () => result('cached', true)),
    });
    await expect(
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'one' },
        normalizedText: 'one',
      }),
    ).resolves.toMatchObject({ data: { value: 'cached' }, cacheHit: true });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('flushes immediately at max size', async () => {
    const { coordinator, invoke } = createCoordinator({
      maxSize: 2,
      invoke: jest.fn(
        async (params: {
          input: { items?: Array<{ requestId: string }> };
        }) => ({
          ...result('batch'),
          data: {
            results: (params.input.items ?? []).map((item) => ({
              requestId: item.requestId,
              result: { value: 'ok' },
            })),
          },
        }),
      ),
    });
    const pending = Promise.all([
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'one' },
        normalizedText: 'one',
      }),
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'two' },
        normalizedText: 'two',
      }),
    ]);
    await pending;
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('keeps valid requestIds when one result is invalid', async () => {
    jest.useFakeTimers();
    const { coordinator } = createCoordinator({
      invoke: jest.fn(
        async (params: {
          input: {
            items?: Array<{ requestId: string; payload: { text: string } }>;
          };
        }) => {
          const items = params.input.items ?? [];
          return {
            ...result('batch'),
            data: {
              results: items.map((item, index) => ({
                requestId: item.requestId,
                result:
                  index === 0 ? { value: 1 } : { value: item.payload.text },
              })),
            },
          };
        },
      ),
    });
    const first = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'one' },
      normalizedText: 'one',
    });
    const second = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'two' },
      normalizedText: 'two',
    });
    first.catch(() => undefined);
    await jest.advanceTimersByTimeAsync(5000);
    await expect(first).rejects.toThrow(/invalid_batch_result/);
    await expect(first).rejects.toBeInstanceOf(AiInvalidOutputError);
    await expect(second).resolves.toMatchObject({ data: { value: 'two' } });
  });

  it('routes every result to its own request by requestId, whatever the order', async () => {
    jest.useFakeTimers();
    const { coordinator } = createCoordinator({
      invoke: jest.fn(
        async (params: {
          input: {
            items?: Array<{ requestId: string; payload: { text: string } }>;
          };
        }) => {
          const items = [...(params.input.items ?? [])].reverse();
          return {
            ...result('batch'),
            data: {
              results: items.map((item) => ({
                requestId: item.requestId,
                result: { value: `answer for ${item.payload.text}` },
              })),
            },
          };
        },
      ),
    });
    const first = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'one' },
      normalizedText: 'one',
    });
    const second = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'two' },
      normalizedText: 'two',
    });
    await jest.advanceTimersByTimeAsync(5000);
    await expect(first).resolves.toMatchObject({
      data: { value: 'answer for one' },
    });
    await expect(second).resolves.toMatchObject({
      data: { value: 'answer for two' },
    });
  });

  it('sends only the item with an invalid result to the fallback', async () => {
    jest.useFakeTimers();
    const invokeFallback = jest.fn(async (params: { input: unknown }) => ({
      ...result('fallback'),
      data: {
        value: `fallback for ${(params.input as { text: string }).text}`,
      },
      provider: 'openai',
      model: 'gpt-5-mini',
    }));
    const { coordinator, invoke } = createCoordinator({
      invokeFallback,
      invoke: jest.fn(
        async (params: {
          input: {
            items?: Array<{ requestId: string; payload: { text: string } }>;
          };
        }) => ({
          ...result('batch'),
          data: {
            results: (params.input.items ?? []).map((item) => ({
              requestId: item.requestId,
              result:
                item.payload.text === 'two'
                  ? { value: 2 }
                  : { value: item.payload.text },
            })),
          },
        }),
      ),
    });
    const first = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'one' },
      normalizedText: 'one',
    });
    const second = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'two' },
      normalizedText: 'two',
    });
    await jest.advanceTimersByTimeAsync(5000);
    await expect(first).resolves.toMatchObject({
      data: { value: 'one' },
      provider: 'gemini',
    });
    await expect(second).resolves.toMatchObject({
      data: { value: 'fallback for two' },
      provider: 'openai',
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invokeFallback).toHaveBeenCalledTimes(1);
    expect(invokeFallback.mock.calls[0][0]).toMatchObject({
      input: { text: 'two' },
    });
    expect(
      (invokeFallback.mock.calls[0] as unknown as [unknown, Error])[1].message,
    ).toMatch(/^invalid_batch_result:/);
  });

  it('sends the exact item JSON schema in the batch envelope', async () => {
    jest.useFakeTimers();
    const { coordinator, invoke } = createCoordinator({
      invoke: jest.fn(
        async (params: {
          input: {
            items?: Array<{ requestId: string; payload: { text: string } }>;
          };
        }) => ({
          ...result('batch'),
          data: {
            results: (params.input.items ?? []).map((item) => ({
              requestId: item.requestId,
              result: { value: item.payload.text },
            })),
          },
        }),
      ),
    });
    const pending = Promise.all([
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'one' },
        normalizedText: 'one',
      }),
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: prompt('claim-linking'),
        input: { text: 'two' },
        normalizedText: 'two',
      }),
    ]);
    await jest.advanceTimersByTimeAsync(5000);
    await pending;
    const params = firstInvokeParams(invoke);
    expect(JSON.stringify(params.schemaOverride)).toContain('"value"');
    // The envelope parse accepts an invalid item; items are validated one by one.
    expect(
      params.prompt.responseSchema.safeParse({
        results: [{ requestId: 'x', result: { value: 1 } }],
      }).success,
    ).toBe(true);
    expect(params.prompt.responseSchema.safeParse({ items: [] }).success).toBe(
      false,
    );
  });

  it('treats a duplicate requestId as an error', async () => {
    jest.useFakeTimers();
    const { coordinator } = createCoordinator({
      invoke: jest.fn(
        async (params: { input: { items?: Array<{ requestId: string }> } }) => {
          const requestId = params.input.items?.[0]?.requestId ?? 'missing';
          return {
            ...result('batch'),
            data: {
              results: [
                { requestId, result: { value: 'one' } },
                { requestId, result: { value: 'dup' } },
                {
                  requestId: params.input.items?.[1]?.requestId,
                  result: { value: 'two' },
                },
              ],
            },
          };
        },
      ),
    });
    const first = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'one' },
      normalizedText: 'one',
    });
    const second = coordinator.invoke({
      trace: TEST_TRACE,
      prompt: prompt('claim-linking'),
      input: { text: 'two' },
      normalizedText: 'two',
    });
    first.catch(() => undefined);
    await jest.advanceTimersByTimeAsync(5000);
    await expect(first).rejects.toThrow(/duplicate_batch_result/);
    await expect(second).resolves.toMatchObject({ data: { value: 'two' } });
  });

  it('uses responseSchemaWithoutEvidence when evidence is disabled', async () => {
    jest.useFakeTimers();
    const withEvidence = z.object({
      value: z.string(),
      evidence: z.string(),
    });
    const withoutEvidence = z.object({
      value: z.string(),
      evidence: z.string().optional(),
    });
    const definition = {
      ...prompt('claim-linking'),
      responseSchema: withEvidence,
      responseSchemaWithoutEvidence: withoutEvidence,
    };
    const { coordinator, invoke } = createCoordinator({
      includeEvidence: false,
      invoke: jest.fn(
        async (params: {
          input: { items?: Array<{ requestId: string }> };
        }) => ({
          ...result('batch'),
          data: {
            results: (params.input.items ?? []).map((item) => ({
              requestId: item.requestId,
              result: { value: 'ok' },
            })),
          },
        }),
      ),
    });
    const pending = Promise.all([
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: definition,
        input: { text: 'one' },
        normalizedText: 'one',
      }),
      coordinator.invoke({
        trace: TEST_TRACE,
        prompt: definition,
        input: { text: 'two' },
        normalizedText: 'two',
      }),
    ]);
    await jest.advanceTimersByTimeAsync(5000);
    await pending;
    const schema = firstInvokeParams(invoke).prompt.responseSchema;
    expect(
      schema.safeParse({
        results: [{ requestId: 'x', result: { value: 'ok' } }],
      }).success,
    ).toBe(true);
  });
});
