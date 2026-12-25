import { Injectable, Logger } from '@nestjs/common';
import { AI_PROVIDER_API_KEY_VARS } from '../../common/config/env.schema';
import { AppConfig } from '../../common/config/app-config.service';
import type { AiModelProvider } from '../interfaces/ai-model.provider';
import { ChatModelFactory } from '../providers/chat-model.factory';
import { DisabledAiModelProvider } from '../providers/disabled.ai-model-provider';
import { LangChainAiModelProvider } from '../providers/langchain-ai-model.provider';
import {
  hasProviderCredentials,
  providerSpecFromConfig,
} from '../providers/provider-spec';

/**
 * Selects the provider strategies from the config: the primary
 * (`AI_PROVIDER` + `AI_MODEL`, or the disabled provider when AI is off) and
 * the optional fallback (`AI_FALLBACK_PROVIDER` + `AI_FALLBACK_MODEL`).
 */
@Injectable()
export class AiModelFactory {
  private readonly primary: AiModelProvider;
  private readonly fallback: AiModelProvider | null;

  constructor(appConfig: AppConfig, chatModels: ChatModelFactory) {
    const ai = appConfig.ai;
    this.primary = ai.enabled()
      ? new LangChainAiModelProvider(
          providerSpecFromConfig(ai, ai.provider(), ai.model()),
          chatModels,
        )
      : new DisabledAiModelProvider();
    this.fallback = buildFallback(appConfig, chatModels);
  }

  getPrimary(): AiModelProvider {
    return this.primary;
  }

  /** The provider asked when the primary gives no answer, or null. */
  getFallback(): AiModelProvider | null {
    return this.fallback;
  }
}

/**
 * A fallback exists when AI is on, `AI_FALLBACK_PROVIDER` is not `none`,
 * differs from the primary provider and (for hosted providers) has its key.
 * A configured hosted fallback without its key logs one warning.
 */
function buildFallback(
  appConfig: AppConfig,
  chatModels: ChatModelFactory,
): AiModelProvider | null {
  const ai = appConfig.ai;
  const kind = ai.fallbackProvider();
  if (!ai.enabled() || kind === 'none' || kind === ai.provider()) {
    return null;
  }
  const spec = providerSpecFromConfig(ai, kind, ai.fallbackModel());
  if (!hasProviderCredentials(spec)) {
    new Logger(AiModelFactory.name).warn(
      JSON.stringify({
        event: 'ai_fallback_without_key',
        fallbackProvider: kind,
        missing: AI_PROVIDER_API_KEY_VARS[kind],
        message: `AI_FALLBACK_PROVIDER=${kind} has no API key; running without a fallback model`,
      }),
    );
    return null;
  }
  return new LangChainAiModelProvider(spec, chatModels);
}
