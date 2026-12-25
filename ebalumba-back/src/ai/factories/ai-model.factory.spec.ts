import { Logger } from '@nestjs/common';
import type { AppConfig } from '../../common/config/app-config.service';
import type {
  AiFallbackProviderKind,
  AiProviderKind,
} from '../../common/config/env.schema';
import { ChatModelFactory } from '../providers/chat-model.factory';
import { DisabledAiModelProvider } from '../providers/disabled.ai-model-provider';
import { LangChainAiModelProvider } from '../providers/langchain-ai-model.provider';
import { AiModelFactory } from './ai-model.factory';

interface AiSettings {
  enabled: boolean;
  provider: AiProviderKind;
  model: string;
  fallbackProvider: AiFallbackProviderKind;
  fallbackModel: string;
  geminiApiKey: string;
  openaiApiKey: string;
  anthropicApiKey: string;
}

const DEFAULTS: AiSettings = {
  enabled: true,
  provider: 'gemini',
  model: '',
  fallbackProvider: 'openai',
  fallbackModel: '',
  geminiApiKey: 'gemini-key',
  openaiApiKey: 'openai-key',
  anthropicApiKey: '',
};

function factoryWith(overrides: Partial<AiSettings>): AiModelFactory {
  const settings = { ...DEFAULTS, ...overrides };
  const appConfig = {
    ai: {
      enabled: () => settings.enabled,
      provider: () => settings.provider,
      model: () => settings.model,
      fallbackProvider: () => settings.fallbackProvider,
      fallbackModel: () => settings.fallbackModel,
      geminiApiKey: () => settings.geminiApiKey,
      openaiApiKey: () => settings.openaiApiKey,
      openaiBaseUrl: () => 'https://api.openai.com/v1',
      openaiReasoningEffort: () => 'low',
      anthropicApiKey: () => settings.anthropicApiKey,
      ollamaBaseUrl: () => 'http://localhost:11435',
    },
  } as unknown as AppConfig;
  return new AiModelFactory(appConfig, new ChatModelFactory());
}

describe('AiModelFactory', () => {
  it('uses the disabled provider and no fallback while AI is off', () => {
    const factory = factoryWith({ enabled: false });

    expect(factory.getPrimary()).toBeInstanceOf(DisabledAiModelProvider);
    expect(factory.getFallback()).toBeNull();
  });

  it('adapts the configured primary provider with the default model', () => {
    const primary = factoryWith({}).getPrimary();

    expect(primary).toBeInstanceOf(LangChainAiModelProvider);
    expect(primary).toMatchObject({
      name: 'gemini',
      model: 'gemini-3.1-flash-lite',
    });
  });

  it.each(['openai', 'anthropic', 'ollama'] as const)(
    'selects %s as primary with AI_MODEL',
    (provider) => {
      const primary = factoryWith({
        provider,
        model: 'custom-model',
        anthropicApiKey: 'anthropic-key',
      }).getPrimary();

      expect(primary).toMatchObject({ name: provider, model: 'custom-model' });
    },
  );

  it('builds the fallback from AI_FALLBACK_PROVIDER and AI_FALLBACK_MODEL', () => {
    expect(factoryWith({}).getFallback()).toMatchObject({
      name: 'openai',
      model: 'gpt-5-mini',
    });
    expect(
      factoryWith({
        fallbackProvider: 'ollama',
        fallbackModel: 'qwen3',
      }).getFallback(),
    ).toMatchObject({ name: 'ollama', model: 'qwen3' });
  });

  it.each([
    ['none', { fallbackProvider: 'none' as const }],
    ['the primary provider itself', { fallbackProvider: 'gemini' as const }],
    [
      'a hosted provider without its key',
      { fallbackProvider: 'anthropic' as const, anthropicApiKey: '' },
    ],
  ])('has no fallback for %s', (_case, overrides) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      expect(factoryWith(overrides).getFallback()).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('warns once when a hosted fallback has no key, and not for none', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      factoryWith({ fallbackProvider: 'none' });
      expect(warn).not.toHaveBeenCalled();
      factoryWith({ fallbackProvider: 'anthropic', anthropicApiKey: '' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toContain('AI_ANTHROPIC_API_KEY');
    } finally {
      warn.mockRestore();
    }
  });
});
