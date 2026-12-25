import { AppConfig } from '../../common/config/app-config.service';
import { MessageOrigin } from '../../common/enums';
import { AiBudgetService } from './ai-budget.service';
import {
  AiBudgetExceededError,
  StaleMessageError,
} from '../providers/ai-provider.errors';

const START = Date.UTC(2026, 9, 5, 12, 0, 0);

function createBudget(
  overrides: Partial<{
    maxCallsPerMinute: number;
    maxCallsPerSourcePerMinute: number;
    maxCallsPerOfficialSourcePerMinute: number;
    bulkMaxCallsPerMinute: number;
    budgetMaxWaitMs: number;
    fallbackMaxCallsPerMinute: number;
    fallbackMaxCallsPerDay: number;
    maxMessageAgeMs: number;
  }> = {},
): AiBudgetService {
  const value = {
    maxCallsPerMinute: 1,
    maxCallsPerSourcePerMinute: 6,
    maxCallsPerOfficialSourcePerMinute: 15,
    bulkMaxCallsPerMinute: 1,
    budgetMaxWaitMs: 90_000,
    fallbackMaxCallsPerMinute: 2,
    fallbackMaxCallsPerDay: 3,
    maxMessageAgeMs: 30 * 60_000,
    ...overrides,
  };
  return new AiBudgetService({
    ai: {
      maxCallsPerMinute: () => value.maxCallsPerMinute,
      maxCallsPerSourcePerMinute: () => value.maxCallsPerSourcePerMinute,
      maxCallsPerOfficialSourcePerMinute: () =>
        value.maxCallsPerOfficialSourcePerMinute,
      bulkMaxCallsPerMinute: () => value.bulkMaxCallsPerMinute,
      budgetMaxWaitMs: () => value.budgetMaxWaitMs,
      fallbackMaxCallsPerMinute: () => value.fallbackMaxCallsPerMinute,
      fallbackMaxCallsPerDay: () => value.fallbackMaxCallsPerDay,
    },
    processing: { maxMessageAgeMs: () => value.maxMessageAgeMs },
  } as unknown as AppConfig);
}

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60_000);
}

describe('AiBudgetService', () => {
  let budget: AiBudgetService;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
  });

  afterEach(() => {
    budget?.onModuleDestroy();
    jest.useRealTimers();
  });

  it('waits for the next window instead of failing, freshest message first', async () => {
    budget = createBudget({ budgetMaxWaitMs: 150_000 });
    await budget.acquire({ publishedAt: minutesAgo(1) });
    const order: string[] = [];
    const older = budget
      .acquire({ publishedAt: minutesAgo(10) })
      .then(() => order.push('older'));
    const fresher = budget
      .acquire({ publishedAt: minutesAgo(2) })
      .then(() => order.push('fresher'));
    expect(budget.waiting).toBe(2);

    await jest.advanceTimersByTimeAsync(60_010);
    expect(order).toEqual(['fresher']);

    await jest.advanceTimersByTimeAsync(60_010);
    await Promise.all([older, fresher]);
    expect(order).toEqual(['fresher', 'older']);
  });

  it('resolves with 0 for a free slot and with the queued time after a wait', async () => {
    budget = createBudget({ budgetMaxWaitMs: 150_000 });
    await expect(budget.acquire({})).resolves.toBe(0);
    const waited = budget.acquire({});

    await jest.advanceTimersByTimeAsync(60_010);

    await expect(waited).resolves.toBeGreaterThanOrEqual(60_000);
  });

  it('gives up with ai_budget_exceeded after the maximum wait', async () => {
    budget = createBudget({ budgetMaxWaitMs: 30_000 });
    await budget.acquire({});
    const waiting = budget.acquire({});
    const settled = expect(waiting).rejects.toBeInstanceOf(
      AiBudgetExceededError,
    );

    await jest.advanceTimersByTimeAsync(30_001);
    await settled;
    expect(budget.waiting).toBe(0);
  });

  it('drops a LIVE waiter whose message went stale while waiting', async () => {
    budget = createBudget({ maxMessageAgeMs: 30 * 60_000 });
    await budget.acquire({});
    const waiting = budget.acquire({ publishedAt: minutesAgo(29.5) });
    const settled = expect(waiting).rejects.toBeInstanceOf(StaleMessageError);

    await jest.advanceTimersByTimeAsync(60_010);
    await settled;
  });

  it('rejects an already stale LIVE call at once but lets an old BULK call wait', async () => {
    budget = createBudget();
    await budget.acquire({});
    await expect(
      budget.acquire({ publishedAt: minutesAgo(45) }),
    ).rejects.toBeInstanceOf(StaleMessageError);
    await expect(
      budget.acquire({
        origin: MessageOrigin.BULK,
        publishedAt: minutesAgo(600),
      }),
    ).resolves.toBe(0);
  });

  it('keeps BULK calls on their own budget so they never take a LIVE slot', async () => {
    budget = createBudget({
      maxCallsPerMinute: 1,
      bulkMaxCallsPerMinute: 1,
      budgetMaxWaitMs: 0,
    });
    await expect(budget.acquire({ origin: MessageOrigin.BULK })).resolves.toBe(
      0,
    );

    await expect(
      budget.acquire({ origin: MessageOrigin.BULK }),
    ).rejects.toBeInstanceOf(AiBudgetExceededError);
    await expect(budget.acquire({ origin: MessageOrigin.LIVE })).resolves.toBe(
      0,
    );
  });

  it('gives official sources their own per-source limit', async () => {
    budget = createBudget({
      maxCallsPerMinute: 20,
      maxCallsPerSourcePerMinute: 1,
      maxCallsPerOfficialSourcePerMinute: 3,
      budgetMaxWaitMs: 0,
    });
    await budget.acquire({ sourceId: 'alarm', official: true });
    await budget.acquire({ sourceId: 'channel' });

    await expect(
      budget.acquire({ sourceId: 'alarm', official: true }),
    ).resolves.toBe(0);
    await expect(
      budget.acquire({ sourceId: 'channel' }),
    ).rejects.toBeInstanceOf(AiBudgetExceededError);
  });

  it('drops an aborted waiter so it never takes a later slot', async () => {
    budget = createBudget({ maxCallsPerMinute: 1 });
    await budget.acquire({});
    const controller = new AbortController();
    const waiting = budget.acquire({}, controller.signal);
    expect(budget.waiting).toBe(1);

    controller.abort(new Error('run timed out'));
    await expect(waiting).rejects.toThrow('run timed out');
    expect(budget.waiting).toBe(0);

    jest.setSystemTime(START + 61_000);
    await expect(budget.acquire({})).resolves.toBe(0);
  });

  it('rejects at once when the signal is already aborted', async () => {
    budget = createBudget({ maxCallsPerMinute: 1 });
    await budget.acquire({});
    const controller = new AbortController();
    controller.abort(new Error('gone'));
    await expect(budget.acquire({}, controller.signal)).rejects.toThrow('gone');
    expect(budget.waiting).toBe(0);
  });

  it('limits the fallback per minute and per day', () => {
    budget = createBudget({
      fallbackMaxCallsPerMinute: 2,
      fallbackMaxCallsPerDay: 3,
    });
    expect(budget.tryAcquireFallback()).toBe(true);
    expect(budget.tryAcquireFallback()).toBe(true);
    expect(budget.tryAcquireFallback()).toBe(false);

    jest.setSystemTime(START + 61_000);
    expect(budget.tryAcquireFallback()).toBe(true);
    expect(budget.tryAcquireFallback()).toBe(false);

    jest.setSystemTime(START + 86_400_001);
    expect(budget.tryAcquireFallback()).toBe(true);
  });

  it('reports window usage against the configured limits', async () => {
    budget = createBudget({ maxCallsPerMinute: 5, bulkMaxCallsPerMinute: 4 });
    await budget.acquire({ sourceId: 'northfield-watch' });
    await budget.acquire({ origin: MessageOrigin.BULK });
    budget.tryAcquireFallback();

    expect(budget.stats()).toEqual({
      windowStartedAt: new Date(START).toISOString(),
      liveCallsThisMinute: 1,
      bulkCallsThisMinute: 1,
      waitingCalls: 0,
      fallbackCallsThisMinute: 1,
      fallbackCallsToday: 1,
      limits: {
        liveCallsPerMinute: 5,
        bulkCallsPerMinute: 4,
        callsPerSourcePerMinute: 6,
        callsPerOfficialSourcePerMinute: 15,
        fallbackCallsPerMinute: 2,
        fallbackCallsPerDay: 3,
      },
    });

    jest.setSystemTime(START + 60_001);
    expect(budget.stats()).toMatchObject({
      liveCallsThisMinute: 0,
      bulkCallsThisMinute: 0,
      fallbackCallsThisMinute: 0,
      fallbackCallsToday: 1,
    });
  });
});
