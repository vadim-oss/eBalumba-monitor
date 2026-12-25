import {
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import type {
  ChatMessage,
  LlmTokenUsage,
} from '../interfaces/ai-model.provider';

/**
 * Pure helpers that read a LangChain chat answer the same way for every
 * provider: LangChain already normalises token usage into `usage_metadata`;
 * the finish reason stays provider-specific in `response_metadata` and is
 * mapped here.
 */

const MAX_THINKING_SUMMARY_CHARS = 4000;

export function toLangChainMessages(messages: ChatMessage[]): BaseMessage[] {
  return messages.map((message) =>
    message.role === 'system'
      ? new SystemMessage(message.content)
      : new HumanMessage(message.content),
  );
}

interface ReasoningPart {
  type?: string;
  thought?: boolean;
  reasoning?: string;
  text?: string;
}

/**
 * The fields read from a chat answer (`AIMessage` / `AIMessageChunk`). Read
 * structurally because the raw answer is passed around as `unknown`.
 */
interface RawChatAnswer {
  content?: unknown;
  contentBlocks?: unknown;
  usage_metadata?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    output_token_details?: { reasoning?: number };
  };
  response_metadata?: Record<string, unknown>;
}

function asRawAnswer(raw: unknown): RawChatAnswer | null {
  return raw !== null && typeof raw === 'object' ? raw : null;
}

/** Reasoning / thought blocks of the answer, joined and capped; null when none. */
export function extractThinkingSummary(raw: unknown): string | null {
  const answer = asRawAnswer(raw);
  if (!answer) {
    return null;
  }
  let thoughts = reasoningTexts(answer.contentBlocks);
  if (thoughts.length === 0) {
    thoughts = reasoningTexts(answer.content);
  }
  if (thoughts.length === 0) {
    return null;
  }
  return thoughts.join('\n').slice(0, MAX_THINKING_SUMMARY_CHARS);
}

function reasoningTexts(parts: unknown): string[] {
  if (!Array.isArray(parts)) {
    return [];
  }
  return (parts as unknown[])
    .filter(
      (part): part is ReasoningPart =>
        part !== null && typeof part === 'object',
    )
    .filter(
      (part) =>
        part.thought === true ||
        part.type === 'reasoning' ||
        part.type === 'thinking',
    )
    .map((part) => (part.reasoning ?? part.text ?? '').trim())
    .filter((text) => text.length > 0);
}

export function extractUsage(raw: unknown): LlmTokenUsage | null {
  const usage = asRawAnswer(raw)?.usage_metadata;
  if (!usage) {
    return null;
  }
  return {
    inputTokens: usage.input_tokens ?? null,
    outputTokens: usage.output_tokens ?? null,
    totalTokens: usage.total_tokens ?? null,
    reasoningTokens: usage.output_token_details?.reasoning ?? null,
  };
}

/**
 * Provider finish reasons mapped onto one vocabulary: `stop`, `length`,
 * `tool_calls`, `content_filter`. Unknown values pass through lower-cased.
 */
const FINISH_REASONS: Readonly<Record<string, string>> = {
  stop: 'stop',
  end_turn: 'stop',
  stop_sequence: 'stop',
  length: 'length',
  max_tokens: 'length',
  tool_calls: 'tool_calls',
  tool_use: 'tool_calls',
  function_call: 'tool_calls',
  content_filter: 'content_filter',
  safety: 'content_filter',
  recitation: 'content_filter',
  blocklist: 'content_filter',
  prohibited_content: 'content_filter',
  spii: 'content_filter',
  refusal: 'content_filter',
};

/** Response metadata keys: OpenAI, Gemini, Anthropic, Ollama. */
const FINISH_REASON_KEYS = [
  'finish_reason',
  'finishReason',
  'stop_reason',
  'done_reason',
] as const;

export function extractFinishReason(raw: unknown): string | null {
  const metadata = asRawAnswer(raw)?.response_metadata;
  if (!metadata) {
    return null;
  }
  for (const key of FINISH_REASON_KEYS) {
    const value = metadata[key];
    if (typeof value === 'string' && value.length > 0) {
      return normalizeFinishReason(value);
    }
  }
  return null;
}

export function normalizeFinishReason(value: string): string {
  const key = value.trim().toLowerCase();
  return FINISH_REASONS[key] ?? key;
}
