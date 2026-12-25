import { wrapExternalError } from '../../common/logging/error-serialize';

/** A provider call that did not answer within its timeout. */
export class AiProviderTimeoutError extends Error {
  constructor(
    readonly provider: string,
    readonly model: string,
    readonly timeoutMs: number,
    cause?: unknown,
  ) {
    super(`${provider} request timed out after ${timeoutMs}ms`, {
      cause: cause instanceof Error ? cause : undefined,
    });
    this.name = 'AiProviderTimeoutError';
  }
}

/**
 * The provider answered, but the answer (or one item of a batch answer) does
 * not match the expected structured shape.
 */
export class AiInvalidOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiInvalidOutputError';
  }
}

/**
 * The primary call budget (`AI_MAX_CALLS_PER_*`) stayed used up for the whole
 * maximum wait, or the budget was shut down while the call waited.
 */
export class AiBudgetExceededError extends Error {
  constructor() {
    super('ai_budget_exceeded');
    this.name = 'AiBudgetExceededError';
  }
}

/**
 * A LIVE message left the freshness window (`PROCESSING_MAX_MESSAGE_AGE_MINUTES`)
 * before it got a budget slot; it is never retried and never sent to the
 * fallback provider.
 */
export class StaleMessageError extends Error {
  constructor() {
    super('stale');
    this.name = 'StaleMessageError';
  }
}

/** An `AI_PROVIDER` / `AI_FALLBACK_PROVIDER` value no factory branch builds. */
export class UnsupportedAiProviderError extends Error {
  constructor(readonly provider: string) {
    super(`Unsupported AI provider: ${provider}`);
    this.name = 'UnsupportedAiProviderError';
  }
}

/** A hosted provider was selected without its API key. */
export class MissingAiProviderKeyError extends Error {
  constructor(
    readonly provider: string,
    readonly envVar: string,
  ) {
    super(`${envVar} is not configured for the ${provider} provider`);
    this.name = 'MissingAiProviderKeyError';
  }
}

/**
 * Any other provider failure, with provider and model in the message; the
 * original error stays the `cause` and its errno fields are copied.
 */
export function providerRequestError(
  provider: string,
  model: string,
  cause: unknown,
): Error {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return wrapExternalError(
    `${provider} request failed (model=${model}): ${detail}`,
    cause,
  );
}
