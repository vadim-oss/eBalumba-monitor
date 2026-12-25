import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import { MessageOrigin } from '../../common/enums';
import {
  AiBudgetExceededError,
  StaleMessageError,
} from '../providers/ai-provider.errors';

/** Who asks for an LLM call; decides which budget and queue order apply. */
export interface AiBudgetRequest {
  sourceId?: string;
  /** LIVE (default) uses the live budget; BULK (demo ingestion, reprocessing, CLI) its own. */
  origin?: MessageOrigin;
  /** Message time: fresher waiters go first, stale LIVE ones are dropped. */
  publishedAt?: Date | null;
  /** Official sources get their own per-source limit. */
  official?: boolean;
}

export interface AiBudgetStats {
  windowStartedAt: string;
  liveCallsThisMinute: number;
  bulkCallsThisMinute: number;
  waitingCalls: number;
  fallbackCallsThisMinute: number;
  fallbackCallsToday: number;
  limits: {
    liveCallsPerMinute: number;
    bulkCallsPerMinute: number;
    callsPerSourcePerMinute: number;
    callsPerOfficialSourcePerMinute: number;
    fallbackCallsPerMinute: number;
    fallbackCallsPerDay: number;
  };
}

interface Waiter {
  request: AiBudgetRequest;
  enqueuedAt: number;
  resolve: (waitedMs: number) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  /** Detaches the abort listener of the caller's signal, when one was given. */
  detach: () => void;
}

const WINDOW_MS = 60_000;
const DAY_MS = 86_400_000;

/**
 * Per-minute call budgets for the primary LLM provider and the fallback
 * provider. A call over the budget waits for the next window (freshest
 * message first) up to AI_BUDGET_MAX_WAIT_SEC instead of failing at once;
 * a LIVE waiter whose message leaves the freshness window is dropped with
 * `StaleMessageError`.
 */
@Injectable()
export class AiBudgetService implements OnModuleDestroy {
  private windowStartedAt = Date.now();
  private liveCalls = 0;
  private bulkCalls = 0;
  private readonly perSource = new Map<string, number>();
  private readonly waiters: Waiter[] = [];
  private windowTimer: ReturnType<typeof setTimeout> | null = null;

  private fallbackWindowStartedAt = Date.now();
  private fallbackMinuteCalls = 0;
  private fallbackDayStartedAt = Date.now();
  private fallbackDayCalls = 0;

  constructor(private readonly appConfig: AppConfig) {}

  onModuleDestroy(): void {
    if (this.windowTimer) {
      clearTimeout(this.windowTimer);
      this.windowTimer = null;
    }
    for (const waiter of this.waiters.splice(0)) {
      this.clearWaiterTimer(waiter);
      waiter.detach();
      waiter.reject(new AiBudgetExceededError());
    }
  }

  private canCall(request: AiBudgetRequest): boolean {
    this.rotateWindow();
    const normalized = normalizeRequest(request);
    if (normalized.origin === MessageOrigin.BULK) {
      return this.bulkCalls < this.appConfig.ai.bulkMaxCallsPerMinute();
    }
    if (this.liveCalls >= this.appConfig.ai.maxCallsPerMinute()) {
      return false;
    }
    if (normalized.sourceId) {
      const perSourceMax = normalized.official
        ? this.appConfig.ai.maxCallsPerOfficialSourcePerMinute()
        : this.appConfig.ai.maxCallsPerSourcePerMinute();
      if ((this.perSource.get(normalized.sourceId) ?? 0) >= perSourceMax) {
        return false;
      }
    }
    return true;
  }

  private record(request: AiBudgetRequest): void {
    this.rotateWindow();
    const normalized = normalizeRequest(request);
    if (normalized.origin === MessageOrigin.BULK) {
      this.bulkCalls += 1;
      return;
    }
    this.liveCalls += 1;
    if (normalized.sourceId) {
      this.perSource.set(
        normalized.sourceId,
        (this.perSource.get(normalized.sourceId) ?? 0) + 1,
      );
    }
  }

  /**
   * Takes a primary-LLM slot, waiting for the next window when the budget is
   * used up, and resolves with the time spent waiting (0 when a slot was
   * free). Rejects with `AiBudgetExceededError` after the maximum wait and
   * with `StaleMessageError` when a LIVE message gets too old while waiting.
   * Aborting `signal` drops the waiter (it never takes a later slot) and
   * rejects with the signal's reason.
   */
  acquire(
    request: AiBudgetRequest = {},
    signal?: AbortSignal,
  ): Promise<number> {
    if (signal?.aborted) {
      return Promise.reject(abortReasonOf(signal));
    }
    if (this.canCall(request)) {
      this.record(request);
      return Promise.resolve(0);
    }
    if (this.isStale(request)) {
      return Promise.reject(new StaleMessageError());
    }
    const maxWaitMs = this.appConfig.ai.budgetMaxWaitMs();
    if (maxWaitMs <= 0) {
      return Promise.reject(new AiBudgetExceededError());
    }
    return new Promise<number>((resolve, reject) => {
      const waiter: Waiter = {
        request,
        enqueuedAt: Date.now(),
        resolve,
        reject,
        timer: null,
        detach: () => undefined,
      };
      waiter.timer = setTimeout(() => {
        this.dropWaiter(waiter, new AiBudgetExceededError());
      }, maxWaitMs);
      waiter.timer.unref?.();
      if (signal) {
        const onAbort = () => this.dropWaiter(waiter, abortReasonOf(signal));
        signal.addEventListener('abort', onAbort, { once: true });
        waiter.detach = () => signal.removeEventListener('abort', onAbort);
      }
      this.waiters.push(waiter);
      this.scheduleWindowTimer();
    });
  }

  /** Takes a fallback-provider slot: per-minute and per-day ceilings. */
  tryAcquireFallback(): boolean {
    const now = Date.now();
    if (now - this.fallbackWindowStartedAt >= WINDOW_MS) {
      this.fallbackWindowStartedAt = now;
      this.fallbackMinuteCalls = 0;
    }
    if (now - this.fallbackDayStartedAt >= DAY_MS) {
      this.fallbackDayStartedAt = now;
      this.fallbackDayCalls = 0;
    }
    if (
      this.fallbackMinuteCalls >=
        this.appConfig.ai.fallbackMaxCallsPerMinute() ||
      this.fallbackDayCalls >= this.appConfig.ai.fallbackMaxCallsPerDay()
    ) {
      return false;
    }
    this.fallbackMinuteCalls += 1;
    this.fallbackDayCalls += 1;
    return true;
  }

  /** Waiting calls, for metrics and tests. */
  get waiting(): number {
    return this.waiters.length;
  }

  /** Usage of the current windows against the configured limits. */
  stats(): AiBudgetStats {
    this.rotateWindow();
    const now = Date.now();
    const fallbackMinuteCalls =
      now - this.fallbackWindowStartedAt >= WINDOW_MS
        ? 0
        : this.fallbackMinuteCalls;
    const fallbackDayCalls =
      now - this.fallbackDayStartedAt >= DAY_MS ? 0 : this.fallbackDayCalls;
    const ai = this.appConfig.ai;
    return {
      windowStartedAt: new Date(this.windowStartedAt).toISOString(),
      liveCallsThisMinute: this.liveCalls,
      bulkCallsThisMinute: this.bulkCalls,
      waitingCalls: this.waiters.length,
      fallbackCallsThisMinute: fallbackMinuteCalls,
      fallbackCallsToday: fallbackDayCalls,
      limits: {
        liveCallsPerMinute: ai.maxCallsPerMinute(),
        bulkCallsPerMinute: ai.bulkMaxCallsPerMinute(),
        callsPerSourcePerMinute: ai.maxCallsPerSourcePerMinute(),
        callsPerOfficialSourcePerMinute:
          ai.maxCallsPerOfficialSourcePerMinute(),
        fallbackCallsPerMinute: ai.fallbackMaxCallsPerMinute(),
        fallbackCallsPerDay: ai.fallbackMaxCallsPerDay(),
      },
    };
  }

  private drain(): void {
    this.rotateWindow();
    const ordered = [...this.waiters].sort(freshestFirst);
    for (const waiter of ordered) {
      if (this.isStale(waiter.request)) {
        this.dropWaiter(waiter, new StaleMessageError());
        continue;
      }
      if (!this.canCall(waiter.request)) {
        continue;
      }
      this.record(waiter.request);
      this.removeWaiter(waiter);
      waiter.resolve(Math.max(1, Date.now() - waiter.enqueuedAt));
    }
    if (this.waiters.length > 0) {
      this.scheduleWindowTimer();
    }
  }

  private scheduleWindowTimer(): void {
    if (this.windowTimer) {
      return;
    }
    const delay = Math.max(this.windowStartedAt + WINDOW_MS - Date.now(), 0);
    this.windowTimer = setTimeout(() => {
      this.windowTimer = null;
      this.drain();
    }, delay + 5);
    this.windowTimer.unref?.();
  }

  private dropWaiter(waiter: Waiter, error: Error): void {
    if (!this.removeWaiter(waiter)) {
      return;
    }
    waiter.reject(error);
  }

  private removeWaiter(waiter: Waiter): boolean {
    const index = this.waiters.indexOf(waiter);
    if (index < 0) {
      return false;
    }
    this.waiters.splice(index, 1);
    this.clearWaiterTimer(waiter);
    waiter.detach();
    return true;
  }

  private clearWaiterTimer(waiter: Waiter): void {
    if (waiter.timer) {
      clearTimeout(waiter.timer);
      waiter.timer = null;
    }
  }

  private isStale(request: AiBudgetRequest): boolean {
    if ((request.origin ?? MessageOrigin.LIVE) !== MessageOrigin.LIVE) {
      return false;
    }
    const maxAgeMs = this.appConfig.processing.maxMessageAgeMs();
    const publishedAt = request.publishedAt
      ? new Date(request.publishedAt).getTime()
      : NaN;
    return (
      Boolean(maxAgeMs) &&
      Number.isFinite(publishedAt) &&
      Date.now() - publishedAt > maxAgeMs
    );
  }

  private rotateWindow(): void {
    if (Date.now() - this.windowStartedAt < WINDOW_MS) {
      return;
    }
    this.windowStartedAt = Date.now();
    this.liveCalls = 0;
    this.bulkCalls = 0;
    this.perSource.clear();
  }
}

function abortReasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error('budget wait aborted');
}

function normalizeRequest(
  request: AiBudgetRequest,
): AiBudgetRequest & { origin: MessageOrigin } {
  return { ...request, origin: request.origin ?? MessageOrigin.LIVE };
}

function freshestFirst(left: Waiter, right: Waiter): number {
  return waiterTime(right) - waiterTime(left);
}

function waiterTime(waiter: Waiter): number {
  const published = waiter.request.publishedAt
    ? new Date(waiter.request.publishedAt).getTime()
    : NaN;
  return Number.isFinite(published) ? published : waiter.enqueuedAt;
}
