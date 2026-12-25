import {
  AiBudgetExceededError,
  AiProviderTimeoutError,
  StaleMessageError,
} from '../providers/ai-provider.errors';

/**
 * Settles with `call`, or rejects with `timeoutError` once
 * `timeoutError.timeoutMs` passes; the timeout also aborts the run so the
 * in-flight request is cancelled.
 */
export async function withCallTimeout<T>(
  call: Promise<T>,
  run: AbortController,
  timeoutError: AiProviderTimeoutError,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(timeoutError);
      run.abort(timeoutError);
    }, timeoutError.timeoutMs);
  });
  try {
    return await Promise.race([call, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `createAgent` wraps an error thrown inside middleware (the budget wait,
 * the per-call timeout) in a `MiddlewareError` with the original as
 * `cause`; the caller matches these errors by class, so the original is
 * rethrown.
 */
export function knownErrorOf(
  error: unknown,
): AiBudgetExceededError | StaleMessageError | AiProviderTimeoutError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (
      current instanceof AiBudgetExceededError ||
      current instanceof StaleMessageError ||
      current instanceof AiProviderTimeoutError
    ) {
      return current;
    }
    current = current.cause;
  }
  return null;
}
