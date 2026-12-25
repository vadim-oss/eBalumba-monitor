import {
  AiBudgetExceededError,
  AiInvalidOutputError,
  AiProviderTimeoutError,
  StaleMessageError,
} from '../ai/providers/ai-provider.errors';

/**
 * Why a message that needed the LLM got no LLM answer. Stored in `message_understanding_runs`
 * so such runs are not mistaken for ordinary DETERMINISTIC ones.
 */
export enum LlmSkipReason {
  /** AI_ENABLED=false: expected, never retried. */
  AI_DISABLED = 'ai_disabled',
  /** Our own primary call budget (AI_MAX_CALLS_PER_*) was used up. */
  AI_BUDGET_EXCEEDED = 'ai_budget_exceeded',
  TIMEOUT = 'timeout',
  /** The provider answered, but not in the expected structured shape. */
  INVALID_OUTPUT = 'invalid_output',
  /** Any other provider or transport failure. */
  PROVIDER_ERROR = 'provider_error',
  /**
   * A LIVE message older than the freshness window: never retried
   * (PROCESSING_MAX_MESSAGE_AGE_MINUTES).
   */
  STALE = 'stale',
}

export function llmSkipReasonOf(error: unknown): LlmSkipReason {
  if (error instanceof AiBudgetExceededError) {
    return LlmSkipReason.AI_BUDGET_EXCEEDED;
  }
  if (error instanceof StaleMessageError) {
    return LlmSkipReason.STALE;
  }
  if (
    error instanceof AiProviderTimeoutError ||
    (error instanceof Error && error.name === 'AbortError')
  ) {
    return LlmSkipReason.TIMEOUT;
  }
  if (error instanceof AiInvalidOutputError) {
    return LlmSkipReason.INVALID_OUTPUT;
  }
  return LlmSkipReason.PROVIDER_ERROR;
}
