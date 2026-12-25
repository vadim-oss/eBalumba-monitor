import type { StructuredOutputMethodOptions } from '@langchain/core/language_models/base';
import type { AppConfig } from '../../common/config/app-config.service';
import {
  AI_PROVIDER_API_KEY_VARS,
  type AiProviderKind,
  type OpenAiReasoningEffort,
} from '../../common/config/env.schema';
import type { ThinkingSummariesMode } from '../interfaces/ai-model.provider';

/** Everything `ChatModelFactory.create` needs to build one chat model. */
export interface ProviderSpec {
  kind: AiProviderKind;
  /** Resolved model name (the provider default when none is configured). */
  model: string;
  /** Empty for providers without a key (Ollama). */
  apiKey: string;
  /** API endpoint override; null keeps the SDK default. */
  baseUrl: string | null;
  /** Used by OpenAI reasoning models only. */
  reasoningEffort: OpenAiReasoningEffort | null;
  /**
   * Gemini returns thought summaries when `auto`; other providers ignore it.
   * The adapter sets it per request.
   */
  thinkingSummaries: ThinkingSummariesMode;
}

export interface AiProviderProfile {
  /** Human-readable name used in error messages. */
  label: string;
  defaultModel: string;
  /**
   * How `withStructuredOutput` asks this provider for JSON. Native JSON
   * schema output where the provider has it; Anthropic answers through a
   * forced tool call. `strict` stays off for OpenAI because the prompt
   * schemas have optional fields; every answer is validated by Zod anyway.
   */
  structuredOutput: StructuredOutputMethodOptions<true>;
}

export const AI_PROVIDER_PROFILES: Record<AiProviderKind, AiProviderProfile> = {
  gemini: {
    label: 'Gemini',
    defaultModel: 'gemini-3.1-flash-lite',
    structuredOutput: { method: 'jsonSchema', includeRaw: true },
  },
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-5-mini',
    structuredOutput: { method: 'jsonSchema', strict: false, includeRaw: true },
  },
  anthropic: {
    label: 'Anthropic',
    defaultModel: 'claude-haiku-4-5',
    structuredOutput: { method: 'functionCalling', includeRaw: true },
  },
  ollama: {
    label: 'Ollama',
    defaultModel: 'llama3.2',
    structuredOutput: { method: 'jsonSchema', includeRaw: true },
  },
};

/** Builds the spec of `kind` from the application config. */
export function providerSpecFromConfig(
  ai: AppConfig['ai'],
  kind: AiProviderKind,
  model: string,
): ProviderSpec {
  const base = {
    kind,
    model: model.trim() || AI_PROVIDER_PROFILES[kind].defaultModel,
    apiKey: '',
    baseUrl: null,
    reasoningEffort: null,
    thinkingSummaries: 'none' as const,
  };
  switch (kind) {
    case 'gemini':
      return { ...base, apiKey: ai.geminiApiKey() };
    case 'openai':
      return {
        ...base,
        apiKey: ai.openaiApiKey(),
        baseUrl: ai.openaiBaseUrl(),
        reasoningEffort: ai.openaiReasoningEffort(),
      };
    case 'anthropic':
      return { ...base, apiKey: ai.anthropicApiKey() };
    case 'ollama':
      return { ...base, baseUrl: ai.ollamaBaseUrl() };
  }
}

/** True when the provider can be called: hosted providers need their key. */
export function hasProviderCredentials(spec: ProviderSpec): boolean {
  return AI_PROVIDER_API_KEY_VARS[spec.kind] === null || spec.apiKey !== '';
}
