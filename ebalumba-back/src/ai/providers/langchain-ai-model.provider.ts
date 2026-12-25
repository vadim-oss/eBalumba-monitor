import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';
import type {
  AiModelProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  ThinkingSummariesMode,
} from '../interfaces/ai-model.provider';
import {
  AiProviderTimeoutError,
  providerRequestError,
} from './ai-provider.errors';
import type { ChatModelFactory } from './chat-model.factory';
import {
  extractFinishReason,
  extractThinkingSummary,
  extractUsage,
  toLangChainMessages,
} from './langchain-response';
import { AI_PROVIDER_PROFILES, type ProviderSpec } from './provider-spec';

export type ChatModelSource = Pick<ChatModelFactory, 'create'>;

/**
 * Adapter from any LangChain `BaseChatModel` to the internal
 * `AiModelProvider` strategy: structured output through
 * `withStructuredOutput(schema, { includeRaw: true })` (a Zod schema or a
 * plain JSON Schema object), a per-call timeout through
 * `AbortSignal.timeout`, usage / finish reason read from the raw message, and
 * the request's run name, tags and metadata on the LangChain run (what a
 * LangSmith trace shows when tracing is on).
 * The answer is returned unvalidated; `AiInvocationService` validates it with
 * Zod for every provider alike.
 *
 * Chat models are built lazily (the first call), one per thinking mode,
 * because Gemini fixes thought output at construction time.
 */
export class LangChainAiModelProvider implements AiModelProvider {
  readonly name: string;
  readonly model: string;
  private readonly label: string;
  private readonly chats = new Map<ThinkingSummariesMode, BaseChatModel>();

  constructor(
    private readonly spec: ProviderSpec,
    private readonly chatModels: ChatModelSource,
  ) {
    this.name = spec.kind;
    this.model = spec.model;
    this.label = AI_PROVIDER_PROFILES[spec.kind].label;
  }

  async generateStructured<T>(
    request: StructuredGenerationRequest<unknown>,
  ): Promise<StructuredGenerationResult<T>> {
    const signal = AbortSignal.timeout(request.timeoutMs);
    let response: { parsed: unknown; raw: BaseMessage };
    try {
      const chat = this.chatFor(request.thinkingSummaries ?? 'none');
      response = await chat
        .withStructuredOutput(
          request.schema as Record<string, unknown>,
          AI_PROVIDER_PROFILES[this.spec.kind].structuredOutput,
        )
        .invoke(toLangChainMessages(request.messages), {
          ...request.runConfig,
          signal,
        });
    } catch (error) {
      if (signal.aborted) {
        throw new AiProviderTimeoutError(
          this.label,
          this.model,
          request.timeoutMs,
          error,
        );
      }
      throw providerRequestError(this.label, this.model, error);
    }
    return {
      data: response.parsed as T,
      thinkingSummary: extractThinkingSummary(response.raw),
      usage: extractUsage(response.raw),
      finishReason: extractFinishReason(response.raw),
      rawMessage: response.raw,
    };
  }

  private chatFor(thinkingSummaries: ThinkingSummariesMode): BaseChatModel {
    let chat = this.chats.get(thinkingSummaries);
    if (!chat) {
      chat = this.chatModels.create({ ...this.spec, thinkingSummaries });
      this.chats.set(thinkingSummaries, chat);
    }
    return chat;
  }
}
