import { Injectable } from '@nestjs/common';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogle } from '@langchain/google/node';
import { ChatOllama } from '@langchain/ollama';
import { ChatOpenAI } from '@langchain/openai';
import { AI_PROVIDER_API_KEY_VARS } from '../../common/config/env.schema';
import {
  MissingAiProviderKeyError,
  UnsupportedAiProviderError,
} from './ai-provider.errors';
import type { ProviderSpec } from './provider-spec';

/** Output token cap of one OpenAI or Anthropic answer (batch answers included). */
export const MAX_OUTPUT_TOKENS = 4000;

/**
 * Factory of LangChain chat models: one `BaseChatModel` per provider spec.
 * Retries are off in every SDK because `AiInvocationService` owns the retry
 * story (budget-aware fallback, failed-message retry), and timeouts come per
 * call through an `AbortSignal`.
 */
@Injectable()
export class ChatModelFactory {
  create(spec: ProviderSpec): BaseChatModel {
    switch (spec.kind) {
      case 'gemini':
        return new ChatGoogle({
          apiKey: requireKey(spec),
          model: spec.model,
          maxRetries: 0,
          ...(spec.thinkingSummaries === 'auto'
            ? {
                thinkingConfig: { includeThoughts: true },
                maxReasoningTokens: -1,
              }
            : { maxReasoningTokens: 0 }),
        });
      case 'openai':
        return new ChatOpenAI({
          apiKey: requireKey(spec),
          model: spec.model,
          maxRetries: 0,
          maxTokens: MAX_OUTPUT_TOKENS,
          ...(spec.baseUrl ? { configuration: { baseURL: spec.baseUrl } } : {}),
          ...(spec.reasoningEffort
            ? { reasoning: { effort: spec.reasoningEffort } }
            : {}),
        });
      case 'anthropic':
        return new ChatAnthropic({
          apiKey: requireKey(spec),
          model: spec.model,
          maxRetries: 0,
          maxTokens: MAX_OUTPUT_TOKENS,
        });
      case 'ollama':
        return new ChatOllama({
          model: spec.model,
          maxRetries: 0,
          ...(spec.baseUrl ? { baseUrl: spec.baseUrl } : {}),
        });
      default:
        throw new UnsupportedAiProviderError(String(spec.kind satisfies never));
    }
  }
}

function requireKey(spec: ProviderSpec): string {
  const envVar = AI_PROVIDER_API_KEY_VARS[spec.kind];
  if (envVar && !spec.apiKey) {
    throw new MissingAiProviderKeyError(spec.kind, envVar);
  }
  return spec.apiKey;
}
