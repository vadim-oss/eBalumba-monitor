import { ProcessingStatus, UnderstandingRunStatus } from '../common/enums';
import {
  FAILED_RETRY_BASE_MS,
  FAILED_RETRY_MAX,
  FAILED_RETRY_MAX_DELAY_MS,
  clearedRetrySchedule,
  evaluateFailedRetry,
  nextFailedRetryAt,
  retryScopeFor,
  scheduleAfterFailure,
} from './retry-policy';

const NOW = Date.parse('2026-09-15T10:00:00.000Z');

function failed(retryCount: number, nextRetryAt: Date | null = null) {
  return { processingStatus: ProcessingStatus.FAILED, retryCount, nextRetryAt };
}

describe('retry policy', () => {
  describe('backoff', () => {
    it('doubles from the base delay and caps at the maximum delay', () => {
      const delays = [1, 2, 3, 4, 5, 6, 7].map(
        (count) => nextFailedRetryAt(count, NOW).getTime() - NOW,
      );
      expect(delays).toEqual([
        FAILED_RETRY_BASE_MS,
        FAILED_RETRY_BASE_MS * 2,
        FAILED_RETRY_BASE_MS * 4,
        FAILED_RETRY_BASE_MS * 8,
        FAILED_RETRY_BASE_MS * 16,
        FAILED_RETRY_MAX_DELAY_MS,
        FAILED_RETRY_MAX_DELAY_MS,
      ]);
    });

    it('counts the failure and schedules the next attempt', () => {
      expect(scheduleAfterFailure(0, NOW)).toEqual({
        retryCount: 1,
        nextRetryAt: new Date(NOW + FAILED_RETRY_BASE_MS),
      });
      expect(scheduleAfterFailure(2, NOW)).toEqual({
        retryCount: 3,
        nextRetryAt: new Date(NOW + FAILED_RETRY_BASE_MS * 4),
      });
    });

    it('stops scheduling once the retry budget is spent', () => {
      expect(scheduleAfterFailure(FAILED_RETRY_MAX - 1, NOW)).toEqual({
        retryCount: FAILED_RETRY_MAX,
        nextRetryAt: null,
      });
    });

    it('forgets the failure history after a success', () => {
      expect(clearedRetrySchedule()).toEqual({
        retryCount: 0,
        nextRetryAt: null,
      });
    });
  });

  describe('evaluateFailedRetry', () => {
    it('ignores messages that are not FAILED', () => {
      expect(
        evaluateFailedRetry(
          { ...failed(1), processingStatus: ProcessingStatus.PROCESSED },
          { now: NOW },
        ),
      ).toBe('not_failed');
    });

    it('reports an exhausted budget before looking at the backoff', () => {
      expect(
        evaluateFailedRetry(failed(FAILED_RETRY_MAX, new Date(NOW - 1)), {
          now: NOW,
        }),
      ).toBe('exhausted');
    });

    it('waits until the scheduled attempt', () => {
      expect(
        evaluateFailedRetry(failed(1, new Date(NOW + 1)), { now: NOW }),
      ).toBe('backing_off');
      expect(
        evaluateFailedRetry(failed(1, new Date(NOW + 1)), {
          now: NOW,
          ignoreBackoff: true,
        }),
      ).toBe('due');
    });

    it('is due when the scheduled time has passed or none is set', () => {
      expect(evaluateFailedRetry(failed(1, new Date(NOW)), { now: NOW })).toBe(
        'due',
      );
      expect(evaluateFailedRetry(failed(0), { now: NOW })).toBe('due');
    });
  });

  describe('retryScopeFor', () => {
    it('reuses a completed understanding run', () => {
      expect(retryScopeFor(UnderstandingRunStatus.COMPLETED)).toBe(
        'downstream',
      );
    });

    it.each([
      UnderstandingRunStatus.FAILED,
      UnderstandingRunStatus.MISSING_REPLY_CONTEXT,
      null,
      undefined,
    ])('understands the message again after a %s run', (status) => {
      expect(retryScopeFor(status)).toBe('full');
    });
  });
});
