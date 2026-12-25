import {
  type ProcessingLockClient,
  type ProcessingLockPool,
} from './raw-message-processing-lock';
import { rawMessageProcessingLockKey } from './advisory-lock';
import { buildProcessingLockForSpecs } from './testing/processing-lock.fixture';

function mockAdvisoryPool(): {
  pool: ProcessingLockPool;
  queries: string[];
  keys: unknown[];
  checkedOut: number;
  maxCheckedOut: number;
} {
  const queries: string[] = [];
  const keys: unknown[] = [];
  let checkedOut = 0;
  let maxCheckedOut = 0;
  const pool: ProcessingLockPool = {
    connect: async () => {
      checkedOut += 1;
      maxCheckedOut = Math.max(maxCheckedOut, checkedOut);
      const client: ProcessingLockClient = {
        query: async (sql: string, params?: unknown[]) => {
          queries.push(sql);
          keys.push(params?.[0]);
        },
        release: () => {
          checkedOut -= 1;
        },
      };
      return client;
    },
  };
  return {
    pool,
    queries,
    keys,
    get checkedOut() {
      return checkedOut;
    },
    get maxCheckedOut() {
      return maxCheckedOut;
    },
  };
}

function queuedMessageCount(
  lock: ReturnType<typeof buildProcessingLockForSpecs>,
): number {
  // The per-message queue is private; its size is the leak this checks.
  return lock['tails'].size;
}

describe('RawMessageProcessingLock', () => {
  it('serializes overlapping work for the same rawMessageId in-process', async () => {
    const lock = buildProcessingLockForSpecs();
    const order: string[] = [];
    let overlapping = 0;
    let maxOverlapping = 0;
    let firstHold: (() => void) | undefined;
    const firstHolding = new Promise<void>((resolve) => {
      firstHold = resolve;
    });
    let releaseFirst: (() => void) | undefined;
    const firstContinue = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = lock.withLock('raw-1', async () => {
      overlapping += 1;
      maxOverlapping = Math.max(maxOverlapping, overlapping);
      order.push('first-start');
      firstHold?.();
      await firstContinue;
      order.push('first-end');
      overlapping -= 1;
    });
    await firstHolding;
    const second = lock.withLock('raw-1', async () => {
      overlapping += 1;
      maxOverlapping = Math.max(maxOverlapping, overlapping);
      order.push('second-start');
      order.push('second-end');
      overlapping -= 1;
    });
    releaseFirst?.();
    await Promise.all([first, second]);

    expect(maxOverlapping).toBe(1);
    expect(order).toEqual([
      'first-start',
      'first-end',
      'second-start',
      'second-end',
    ]);
  });

  it('allows different rawMessageIds to run in parallel', async () => {
    const lock = buildProcessingLockForSpecs();
    let releaseA: (() => void) | undefined;
    const holdA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let aStarted = false;
    let bStartedWhileAHeld = false;

    const a = lock.withLock('raw-a', async () => {
      aStarted = true;
      await holdA;
    });
    await Promise.resolve();
    const b = lock.withLock('raw-b', async () => {
      bStartedWhileAHeld = aStarted;
    });
    await b;
    releaseA?.();
    await a;
    expect(bStartedWhileAHeld).toBe(true);
  });

  it('caps concurrent pipelines so a later message waits for a slot', async () => {
    const lock = buildProcessingLockForSpecs({ maxConcurrent: 1 });
    const order: string[] = [];
    let firstStarted!: () => void;
    const firstHolding = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let releaseFirst: (() => void) | undefined;
    const firstContinue = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = lock.withLock('raw-a', async () => {
      order.push('first-start');
      firstStarted();
      await firstContinue;
      order.push('first-end');
    });
    await firstHolding;
    const second = lock.withLock('raw-b', async () => {
      order.push('second');
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual(['first-start']);
    releaseFirst?.();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second']);
  });

  it('holds a dedicated-pool advisory lock for the duration of work', async () => {
    const mock = mockAdvisoryPool();
    const lock = buildProcessingLockForSpecs({ lockPool: mock.pool });
    await lock.withLock('raw-1', async () => {
      expect(mock.queries.some((sql) => sql.includes('pg_advisory_lock'))).toBe(
        true,
      );
      expect(
        mock.queries.some((sql) => sql.includes('pg_advisory_unlock')),
      ).toBe(false);
      expect(mock.checkedOut).toBe(1);
    });
    expect(mock.queries.some((sql) => sql.includes('pg_advisory_unlock'))).toBe(
      true,
    );
    expect(mock.keys).toContain(rawMessageProcessingLockKey('raw-1'));
    expect(mock.checkedOut).toBe(0);
  });

  it('does not check out more lock connections than the concurrency cap', async () => {
    const mock = mockAdvisoryPool();
    const lock = buildProcessingLockForSpecs({
      lockPool: mock.pool,
      maxConcurrent: 1,
    });
    let firstStarted!: () => void;
    const firstHolding = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    let releaseFirst: (() => void) | undefined;
    const firstContinue = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = lock.withLock('raw-a', async () => {
      firstStarted();
      await firstContinue;
    });
    await firstHolding;
    const second = lock.withLock('raw-b', async () => undefined);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mock.maxCheckedOut).toBe(1);
    releaseFirst?.();
    await Promise.all([first, second]);
    expect(mock.maxCheckedOut).toBe(1);
    expect(mock.checkedOut).toBe(0);
  });

  it('serializes two instances on the session lock for the same rawMessageId', async () => {
    const advisoryLocks = new Map<
      string,
      { held: boolean; waiters: Array<() => void> }
    >();
    const order: string[] = [];

    async function acquire(key: string): Promise<void> {
      let lock = advisoryLocks.get(key);
      if (!lock) {
        lock = { held: false, waiters: [] };
        advisoryLocks.set(key, lock);
      }
      if (lock.held) {
        order.push('wait');
        await new Promise<void>((resolve) => lock.waiters.push(resolve));
      }
      lock.held = true;
      order.push('acquired');
    }

    function release(key: string): void {
      const lock = advisoryLocks.get(key);
      if (!lock?.held) {
        return;
      }
      lock.held = false;
      lock.waiters.shift()?.();
    }

    const pool: ProcessingLockPool = {
      connect: async () => ({
        query: async (sql: string, params?: unknown[]) => {
          const key = typeof params?.[0] === 'string' ? params[0] : '';
          if (sql.includes('pg_advisory_unlock')) {
            release(key);
            return;
          }
          if (sql.includes('pg_advisory_lock')) {
            await acquire(key);
          }
        },
        release: () => undefined,
      }),
    };
    // Two backend instances share the database but not the in-process queue.
    const instanceA = buildProcessingLockForSpecs({ lockPool: pool });
    const instanceB = buildProcessingLockForSpecs({ lockPool: pool });
    let firstHold: (() => void) | undefined;
    const firstHolding = new Promise<void>((resolve) => {
      firstHold = resolve;
    });
    let releaseFirst: (() => void) | undefined;
    const firstContinue = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = instanceA.withLock('raw-1', async () => {
      firstHold?.();
      await firstContinue;
    });
    await firstHolding;
    const second = instanceB.withLock('raw-1', async () => undefined);
    await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual(['acquired', 'wait']);
    releaseFirst?.();
    await Promise.all([first, second]);
    expect(order).toEqual(['acquired', 'wait', 'acquired']);
  });

  it('drops the per-message queue entry once all work for the message is done', async () => {
    const lock = buildProcessingLockForSpecs();
    let releaseFirst: (() => void) | undefined;
    const firstContinue = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = lock.withLock('raw-1', () => firstContinue);
    const second = lock.withLock('raw-1', async () => undefined);
    const other = lock.withLock('raw-2', async () => {
      throw new Error('work failed');
    });
    await expect(other).rejects.toThrow('work failed');
    expect(queuedMessageCount(lock)).toBe(1);
    releaseFirst?.();
    await Promise.all([first, second]);
    expect(queuedMessageCount(lock)).toBe(0);
  });

  it('destroys the lock connection when the unlock query fails', async () => {
    const releases: Array<Error | boolean | undefined> = [];
    const pool: ProcessingLockPool = {
      connect: async () => ({
        query: async (sql: string) => {
          if (sql.includes('pg_advisory_unlock')) {
            throw new Error('connection reset');
          }
        },
        release: (destroy?: Error | boolean) => {
          releases.push(destroy);
        },
      }),
    };
    const lock = buildProcessingLockForSpecs({ lockPool: pool });
    await expect(lock.withLock('raw-1', async () => 'done')).resolves.toBe(
      'done',
    );
    expect(releases).toHaveLength(1);
    expect(releases[0]).toBeInstanceOf(Error);
    expect((releases[0] as Error).message).toBe('connection reset');
  });

  it('returns the lock connection to the pool after a clean unlock', async () => {
    const mock = mockAdvisoryPool();
    const releases: Array<Error | boolean | undefined> = [];
    const pool: ProcessingLockPool = {
      connect: async () => {
        const client = await mock.pool.connect();
        return {
          query: client.query,
          release: (destroy?: Error | boolean) => {
            releases.push(destroy);
            client.release(destroy);
          },
        };
      },
    };
    const lock = buildProcessingLockForSpecs({ lockPool: pool });
    await lock.withLock('raw-1', async () => undefined);
    expect(releases).toEqual([undefined]);
  });
});
