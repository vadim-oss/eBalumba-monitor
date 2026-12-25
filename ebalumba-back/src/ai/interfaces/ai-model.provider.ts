import type { TraceRunConfig } from '../tracing/understanding-trace';

export type ThinkingSummariesMode = 'auto' | 'none';

export interface ChatMessage {
  role: 'system' | 'human';
  content: string;
}

export interface LlmTokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reasoningTokens: number | null;
}

export interface StructuredGenerationRequest<TSchema> {
  messages: ChatMessage[];
  schema: TSchema;
  timeoutMs: number;
  thinkingSummaries?: ThinkingSummariesMode;
  /** Run name, tags and metadata of the LangChain run (see `traceRunConfig`). */
  runConfig: TraceRunConfig;
}

export interface StructuredGenerationResult<T> {
  data: T;
  thinkingSummary: string | null;
  usage: LlmTokenUsage | null;
  finishReason: string | null;
  rawMessage: unknown;
}

/**
 * Strategy interface of one LLM provider: send chat messages, get back a JSON
 * answer for the given schema. `name` is the provider kind (`gemini`,
 * `openai`, ...) and `model` the resolved model name; both go into cache keys,
 * logs and run records.
 */
export interface AiModelProvider {
  readonly name: string;
  readonly model: string;
  generateStructured<T>(
    request: StructuredGenerationRequest<unknown>,
  ): Promise<StructuredGenerationResult<T>>;
}
