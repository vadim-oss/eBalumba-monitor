import {
  AIMessage,
  AIMessageChunk,
  HumanMessage,
  SystemMessage,
} from '@langchain/core/messages';
import { z } from 'zod';
import {
  ScriptedChatModel,
  structuredToolReply,
  type ScriptedReply,
} from '../testing/scripted-chat-model';
import { TEST_TRACE, TraceCapture } from '../testing/trace-capture';
import { traceRunConfig } from '../tracing/understanding-trace';
import { AiProviderTimeoutError } from './ai-provider.errors';
import { LangChainAiModelProvider } from './langchain-ai-model.provider';
import {
  extractFinishReason,
  extractThinkingSummary,
  normalizeFinishReason,
} from './langchain-response';
import type { ProviderSpec } from './provider-spec';
import {
  llmSkipReasonOf,
  LlmSkipReason,
} from '../../processing/llm-skip-reason';
import { classifyLlmError } from '../logging/classify-llm-error';

const AnswerSchema = z.object({
  decision: z.enum(['selected', 'unresolved']),
  regionCode: z.string().optional(),
});

const SPEC: ProviderSpec = {
  kind: 'anthropic',
  model: 'claude-haiku-4-5',
  apiKey: 'test-key',
  baseUrl: null,
  reasoningEffort: null,
  thinkingSummaries: 'none',
};

function providerWith(
  reply: ScriptedReply,
  spec: ProviderSpec = SPEC,
): {
  provider: LangChainAiModelProvider;
  chat: ScriptedChatModel;
  specs: ProviderSpec[];
  capture: TraceCapture;
} {
  const capture = new TraceCapture();
  const chat = new ScriptedChatModel(reply, { callbacks: [capture] });
  const specs: ProviderSpec[] = [];
  const provider = new LangChainAiModelProvider(spec, {
    create: (built) => {
      specs.push(built);
      return chat;
    },
  });
  return { provider, chat, specs, capture };
}

const request = {
  messages: [
    { role: 'system' as const, content: 'Pick one candidate.' },
    { role: 'human' as const, content: '{"text":"Millbrook"}' },
  ],
  schema: AnswerSchema,
  timeoutMs: 1000,
  runConfig: traceRunConfig({
    ...TEST_TRACE,
    prompt: { id: 'ambiguity-resolution', version: 8 },
    model: { provider: 'anthropic', model: 'claude-haiku-4-5' },
  }),
};

describe('LangChainAiModelProvider', () => {
  it('reports the provider kind and resolved model', () => {
    const { provider } = providerWith(() => structuredToolReply({}));
    expect(provider.name).toBe('anthropic');
    expect(provider.model).toBe('claude-haiku-4-5');
  });

  it('returns the structured answer with usage and finish reason', async () => {
    const { provider, chat } = providerWith(() =>
      structuredToolReply(
        { decision: 'selected', regionCode: 'WESTMOOR_MILLBROOK' },
        {
          response_metadata: { stop_reason: 'tool_use' },
          usage_metadata: {
            input_tokens: 120,
            output_tokens: 30,
            total_tokens: 150,
            output_token_details: { reasoning: 12 },
          },
        },
      ),
    );

    const result = await provider.generateStructured(request);

    expect(result.data).toEqual({
      decision: 'selected',
      regionCode: 'WESTMOOR_MILLBROOK',
    });
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      totalTokens: 150,
      reasoningTokens: 12,
    });
    expect(result.finishReason).toBe('tool_calls');
    expect(result.thinkingSummary).toBeNull();
    expect(result.rawMessage).toBeInstanceOf(AIMessageChunk);
    expect(chat.calls).toHaveLength(1);
    expect(chat.calls[0].messages[0]).toBeInstanceOf(SystemMessage);
    expect(chat.calls[0].messages[1]).toBeInstanceOf(HumanMessage);
    expect(chat.calls[0].options.signal).toBeInstanceOf(AbortSignal);
  });

  it('runs the chat model with the tags and metadata of the request', async () => {
    const { provider, capture } = providerWith(() =>
      structuredToolReply({ decision: 'unresolved' }),
    );

    await provider.generateStructured(request);

    expect(capture.chatModelRuns).toHaveLength(1);
    const [model] = capture.chatModelRuns;
    expect(model.tags).toEqual(
      expect.arrayContaining(['understanding', 'http_api', 'claim-linking']),
    );
    expect(model.metadata).toMatchObject({
      rawMessageId: 'raw-1',
      sourceId: 'source-1',
      sourceKind: 'http_api',
      promptId: 'ambiguity-resolution',
      promptVersion: 8,
      provider: 'anthropic',
      model: 'claude-haiku-4-5',
    });
  });

  it('accepts a plain JSON Schema object (batch calls)', async () => {
    const { provider, chat } = providerWith(() =>
      structuredToolReply({ results: [] }),
    );

    const result = await provider.generateStructured({
      ...request,
      schema: { type: 'object', properties: { results: { type: 'array' } } },
    });

    expect(result.data).toEqual({ results: [] });
    expect(JSON.stringify(chat.boundTools[0])).toContain('"results"');
  });

  it('returns usage null when the answer has no usage metadata', async () => {
    const { provider } = providerWith(() =>
      structuredToolReply({ decision: 'unresolved' }),
    );

    const result = await provider.generateStructured(request);

    expect(result.usage).toBeNull();
    expect(result.finishReason).toBeNull();
  });

  it('passes the parse failure through as data null (Zod validation decides)', async () => {
    const { provider } = providerWith(
      () => new AIMessage({ content: 'no tool call' }),
    );

    const result = await provider.generateStructured(request);

    expect(result.data).toBeNull();
  });

  it('throws a typed timeout error when the model does not answer in time', async () => {
    const { provider } = providerWith(
      (_messages, options) =>
        new Promise<AIMessageChunk>((_, reject) => {
          options.signal?.addEventListener('abort', () =>
            reject(new Error('aborted by signal')),
          );
        }),
    );

    const error = await provider
      .generateStructured({ ...request, timeoutMs: 20 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AiProviderTimeoutError);
    expect(error).toMatchObject({
      message: 'Anthropic request timed out after 20ms',
      provider: 'Anthropic',
      model: 'claude-haiku-4-5',
      timeoutMs: 20,
    });
    expect(llmSkipReasonOf(error)).toBe(LlmSkipReason.TIMEOUT);
    expect(classifyLlmError(error)).toBe('timeout');
  });

  it('times out even when the model ignores the abort signal', async () => {
    const { provider } = providerWith(
      () => new Promise<AIMessageChunk>(() => undefined),
    );

    await expect(
      provider.generateStructured({ ...request, timeoutMs: 20 }),
    ).rejects.toBeInstanceOf(AiProviderTimeoutError);
  });

  it('wraps other failures with provider, model and the original cause', async () => {
    const root = Object.assign(new Error('read ECONNRESET'), {
      code: 'ECONNRESET',
    });
    const { provider } = providerWith(() => Promise.reject(root));

    await expect(provider.generateStructured(request)).rejects.toMatchObject({
      message:
        'Anthropic request failed (model=claude-haiku-4-5): read ECONNRESET',
      code: 'ECONNRESET',
      cause: root,
    });
  });

  it('builds one chat model per thinking mode and reuses it', async () => {
    const { provider, specs } = providerWith(() =>
      structuredToolReply({ decision: 'unresolved' }),
    );

    await provider.generateStructured(request);
    await provider.generateStructured(request);
    await provider.generateStructured({
      ...request,
      thinkingSummaries: 'auto',
    });

    expect(specs.map((spec) => spec.thinkingSummaries)).toEqual([
      'none',
      'auto',
    ]);
    expect(specs[0]).toMatchObject({ kind: 'anthropic', apiKey: 'test-key' });
  });

  it('extracts thinking summaries from reasoning blocks', async () => {
    const { provider } = providerWith(
      () =>
        new AIMessageChunk({
          content: [
            { type: 'reasoning', reasoning: 'Westhaven is named first.' },
          ],
          tool_calls: [
            {
              id: 'call-1',
              name: 'extract',
              args: { decision: 'selected' },
              type: 'tool_call',
            },
          ],
        }),
      { ...SPEC, kind: 'gemini', model: 'gemini-3.1-flash-lite' },
    );

    const result = await provider.generateStructured({
      ...request,
      thinkingSummaries: 'auto',
    });

    expect(result.thinkingSummary).toBe('Westhaven is named first.');
  });
});

describe('finish reason mapping', () => {
  it.each([
    ['stop', 'stop'],
    ['STOP', 'stop'],
    ['end_turn', 'stop'],
    ['stop_sequence', 'stop'],
    ['length', 'length'],
    ['MAX_TOKENS', 'length'],
    ['max_tokens', 'length'],
    ['tool_calls', 'tool_calls'],
    ['tool_use', 'tool_calls'],
    ['content_filter', 'content_filter'],
    ['SAFETY', 'content_filter'],
    ['refusal', 'content_filter'],
    ['MALFORMED_FUNCTION_CALL', 'malformed_function_call'],
  ])('maps %s to %s', (raw, expected) => {
    expect(normalizeFinishReason(raw)).toBe(expected);
  });

  it.each([
    [{ finish_reason: 'length' }, 'length'],
    [{ finishReason: 'STOP' }, 'stop'],
    [{ stop_reason: 'end_turn' }, 'stop'],
    [{ done_reason: 'stop' }, 'stop'],
    [{}, null],
  ])('reads %j from response metadata', (metadata, expected) => {
    expect(
      extractFinishReason(
        new AIMessage({ content: '', response_metadata: metadata }),
      ),
    ).toBe(expected);
  });

  it('returns null thinking summary without reasoning blocks', () => {
    expect(extractThinkingSummary(new AIMessage('json'))).toBeNull();
  });
});
