import { ProcessingStatus, UnderstandingRunStatus } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { ProcessingState } from './state/processing-state';

/**
 * Retry policy for failed message processing: exponential backoff and the
 * decisions whether a FAILED message is due and how much of it to redo.
 * Pure functions over plain values (no clock unless passed, no I/O), so the
 * facade and the retry worker share one definition and specs need no mocks.
 */
export const FAILED_RETRY_MAX = 8;
export const FAILED_RETRY_BASE_MS = 15_000;
/**
 * 15 s → 30 s → 1 → 2 → 4 → 5 min, then every 5 min: all attempts fit the
 * 30-minute freshness window of operational messages.
 */
export const FAILED_RETRY_MAX_DELAY_MS = 5 * 60_000;

export interface RetrySchedule {
  retryCount: number;
  nextRetryAt: Date | null;
}

/** Why a retry attempt does or does not run now. */
export type FailedRetryVerdict =
  'not_failed' | 'exhausted' | 'backing_off' | 'due';

/**
 * `downstream`: the understanding run COMPLETED and only persisting /
 * aggregating / publishing failed, so the run is reused. `full`: the
 * message is understood again from scratch; that includes a run stored as
 * MISSING_REPLY_CONTEXT whose downstream failed, since its reply parent may
 * have arrived since.
 */
export type RetryScope = 'downstream' | 'full';

/** A FAILED message retried, with the scope the retry ran in. */
export interface RetryOutcome {
  scope: RetryScope;
  state: ProcessingState;
}

export function nextFailedRetryAt(retryCount: number, now = Date.now()): Date {
  const exponent = Math.max(retryCount - 1, 0);
  const delay = Math.min(
    FAILED_RETRY_BASE_MS * 2 ** exponent,
    FAILED_RETRY_MAX_DELAY_MS,
  );
  return new Date(now + delay);
}

function canScheduleFailedRetry(retryCount: number): boolean {
  return retryCount < FAILED_RETRY_MAX;
}

/** Schedule after one more failure; no next attempt once the budget is spent. */
export function scheduleAfterFailure(
  previousRetryCount: number,
  now = Date.now(),
): RetrySchedule {
  const retryCount = previousRetryCount + 1;
  return {
    retryCount,
    nextRetryAt: canScheduleFailedRetry(retryCount)
      ? nextFailedRetryAt(retryCount, now)
      : null,
  };
}

/** Schedule after a successful run: the failure history is forgotten. */
export function clearedRetrySchedule(): RetrySchedule {
  return { retryCount: 0, nextRetryAt: null };
}

export function evaluateFailedRetry(
  message: Pick<RawMessage, 'processingStatus' | 'retryCount' | 'nextRetryAt'>,
  options: { ignoreBackoff?: boolean; now?: number } = {},
): FailedRetryVerdict {
  if (message.processingStatus !== ProcessingStatus.FAILED) {
    return 'not_failed';
  }
  if (!canScheduleFailedRetry(message.retryCount)) {
    return 'exhausted';
  }
  const now = options.now ?? Date.now();
  if (
    !options.ignoreBackoff &&
    message.nextRetryAt &&
    message.nextRetryAt.getTime() > now
  ) {
    return 'backing_off';
  }
  return 'due';
}

export function retryScopeFor(
  currentRunStatus: UnderstandingRunStatus | null | undefined,
): RetryScope {
  return currentRunStatus === UnderstandingRunStatus.COMPLETED
    ? 'downstream'
    : 'full';
}
