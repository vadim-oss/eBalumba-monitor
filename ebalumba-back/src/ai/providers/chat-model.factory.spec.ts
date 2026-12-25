import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogle } from '@langchain/google/node';
import { ChatOllama } from '@langchain/ollama';
import { ChatOpenAI } from '@langchain/openai';
import type { AppConfig } from '../../common/config/app-config.service';
import {
  MissingAiProviderKeyError,
  UnsupportedAiProviderError,
} from './ai-provider.errors';
import { ChatModelFactory, MAX_OUTPUT_TOKENS } from './chat-model.factory';
import {
  AI_PROVIDER_PROFILES,
  hasProviderCredentials,
  providerSpecFromConfig,
  type ProviderSpec,
} from './provider-spec';

const factory = new ChatModelFactory();

/** Retry count of the model's request caller (protected in AsyncCaller). */
function retriesOf(chat: unknown): number {
  return (chat as { caller: { maxRetries: number } }).caller.maxRetries;
}

/** Constructor parameters ChatGoogle keeps for building requests. */
function paramsOf(chat: unknown): Record<string, unknown> {
  return (chat as { params: Record<string, unknown> }).params;
}

function spec(overrides: Partial<ProviderSpec>): ProviderSpec {
  return {
    kind: 'gemini',
    model: 'test-model',
    apiKey: 'test-key',
    baseUrl: null,
    reasoningEffort: null,
    thinkingSummaries: 'none',
    ...overrides,
  };
}

describe('ChatModelFactory', () => {
  it('builds ChatGoogle for gemini, with thoughts only in auto mode', () => {
    const plain = factory.create(spec({ kind: 'gemini', model: 'gemini-x' }));
    const thinking = factory.create(
      spec({ kind: 'gemini', model: 'gemini-x', thinkingSummaries: 'auto' }),
    );

    expect(plain).toBeInstanceOf(ChatGoogle);
    expect((plain as ChatGoogle).model).toBe('gemini-x');
    expect(paramsOf(plain)).toMatchObject({
      apiKey: 'test-key',
      maxRetries: 0,
      maxReasoningTokens: 0,
    });
    expect(paramsOf(thinking)).toMatchObject({
      maxReasoningTokens: -1,
      thinkingConfig: { includeThoughts: true },
    });
  });

  it('builds ChatOpenAI with base URL, reasoning effort and no retries', () => {
    const chat = factory.create(
      spec({
        kind: 'openai',
        model: 'gpt-x',
        baseUrl: 'https://llm.example.test/v1',
        reasoningEffort: 'low',
      }),
    );

    expect(chat).toBeInstanceOf(ChatOpenAI);
    expect(chat).toMatchObject({
      model: 'gpt-x',
      apiKey: 'test-key',
      maxTokens: MAX_OUTPUT_TOKENS,
      reasoning: { effort: 'low' },
    });
    expect((chat as ChatOpenAI).clientConfig.baseURL).toBe(
      'https://llm.example.test/v1',
    );
    expect(retriesOf(chat)).toBe(0);
  });

  it('builds ChatAnthropic with an output token cap', () => {
    const chat = factory.create(spec({ kind: 'anthropic', model: 'claude-x' }));

    expect(chat).toBeInstanceOf(ChatAnthropic);
    expect(chat).toMatchObject({
      model: 'claude-x',
      apiKey: 'test-key',
      maxTokens: MAX_OUTPUT_TOKENS,
    });
    expect(retriesOf(chat)).toBe(0);
  });

  it('builds ChatOllama against the configured server without a key', () => {
    const chat = factory.create(
      spec({
        kind: 'ollama',
        model: 'llama-x',
        apiKey: '',
        baseUrl: 'http://ollama:11434',
      }),
    );

    expect(chat).toBeInstanceOf(ChatOllama);
    expect(chat).toMatchObject({
      model: 'llama-x',
      baseUrl: 'http://ollama:11434',
    });
  });

  it.each([
    ['gemini', 'AI_GEMINI_API_KEY'],
    ['openai', 'AI_OPENAI_API_KEY'],
    ['anthropic', 'AI_ANTHROPIC_API_KEY'],
  ] as const)('refuses %s without %s', (kind, envVar) => {
    expect(() => factory.create(spec({ kind, apiKey: '' }))).toThrow(
      new MissingAiProviderKeyError(kind, envVar),
    );
  });

  it('rejects an unknown provider kind', () => {
    expect(() =>
      factory.create(spec({ kind: 'mistral' as ProviderSpec['kind'] })),
    ).toThrow(UnsupportedAiProviderError);
  });
});

describe('providerSpecFromConfig', () => {
  const ai = {
    geminiApiKey: () => 'gemini-key',
    openaiApiKey: () => 'openai-key',
    openaiBaseUrl: () => 'https://api.openai.com/v1',
    openaiReasoningEffort: () => 'medium',
    anthropicApiKey: () => '',
    ollamaBaseUrl: () => 'http://localhost:11435',
  } as unknown as AppConfig['ai'];

  it('fills the provider default model when none is configured', () => {
    for (const kind of ['gemini', 'openai', 'anthropic', 'ollama'] as const) {
      expect(providerSpecFromConfig(ai, kind, ' ').model).toBe(
        AI_PROVIDER_PROFILES[kind].defaultModel,
      );
    }
    expect(providerSpecFromConfig(ai, 'openai', 'gpt-x').model).toBe('gpt-x');
  });

  it('takes each provider its own credentials and endpoint', () => {
    expect(providerSpecFromConfig(ai, 'gemini', '')).toMatchObject({
      apiKey: 'gemini-key',
      baseUrl: null,
      reasoningEffort: null,
    });
    expect(providerSpecFromConfig(ai, 'openai', '')).toMatchObject({
      apiKey: 'openai-key',
      baseUrl: 'https://api.openai.com/v1',
      reasoningEffort: 'medium',
    });
    expect(providerSpecFromConfig(ai, 'ollama', '')).toMatchObject({
      apiKey: '',
      baseUrl: 'http://localhost:11435',
    });
  });

  it('treats Ollama as keyless and hosted providers as needing a key', () => {
    expect(
      hasProviderCredentials(providerSpecFromConfig(ai, 'ollama', '')),
    ).toBe(true);
    expect(
      hasProviderCredentials(providerSpecFromConfig(ai, 'anthropic', '')),
    ).toBe(false);
    expect(
      hasProviderCredentials(providerSpecFromConfig(ai, 'gemini', '')),
    ).toBe(true);
  });
});
