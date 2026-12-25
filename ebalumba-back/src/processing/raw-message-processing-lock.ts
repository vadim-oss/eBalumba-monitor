import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.service';
import {
  acquireAdvisorySessionLock,
  rawMessageProcessingLockKey,
  releaseAdvisorySessionLock,
} from './advisory-lock';

export const PROCESSING_LOCK_POOL_APP_NAME = 'ebalumba-back-locks';

/**
 * Injection token of the lock pool. `ProcessingModule` provides it through
 * `processingLockPoolProvider`, which also owns closing it.
 */
export const PROCESSING_LOCK_POOL = Symbol('PROCESSING_LOCK_POOL');

export type ProcessingLockClient = {
  query: (sql: string, parameters?: unknown[]) => Promise<unknown>;
  /**
   * Returns the connection to the pool; passing an error (or `true`)
   * destroys the connection instead, as `pg`'s `PoolClient.release` does.
   */
  release: (destroy?: Error | boolean) => void;
};

export type ProcessingLockPool = {
  connect: () => Promise<ProcessingLockClient>;
  end?: () => Promise<void>;
};

/**
 * Per-message processing lock in three layers: an in-process queue per raw
 * message id, a concurrency cap over all messages, and a PostgreSQL session
 * advisory lock held on a dedicated connection. The deployment runs one
 * backend process; the advisory layer makes the guarantee hold at the
 * database, so any second process started against the same database (the
 * old container still draining during a restart, a second instance) waits
 * instead of processing the same message at once. The pool comes from the
 * module (`PROCESSING_LOCK_POOL`), which owns and closes it.
 */
@Injectable()
export class RawMessageProcessingLock {
  private readonly logger = new Logger(RawMessageProcessingLock.name);
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly slotWaiters: Array<() => void> = [];
  private slotsInUse = 0;
  private readonly maxConcurrent: number;

  /**
   * `lockPool` is the pool to lock on; `null` disables the PostgreSQL layer
   * (specs build the lock that way through `buildProcessingLockForSpecs`).
   */
  constructor(
    appConfig: AppConfig,
    @Inject(PROCESSING_LOCK_POOL)
    private readonly lockPool: ProcessingLockPool | null,
  ) {
    this.maxConcurrent = appConfig.processing.maxConcurrent();
  }

  async withLock<T>(rawMessageId: string, work: () => Promise<T>): Promise<T> {
    return this.withProcessLock(rawMessageId, () =>
      this.withConcurrencySlot(rawMessageId, () =>
        this.withPostgresLock(rawMessageId, work),
      ),
    );
  }

  private async withConcurrencySlot<T>(
    rawMessageId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    await this.acquireSlot(rawMessageId);
    try {
      return await work();
    } finally {
      this.releaseSlot();
    }
  }

  private acquireSlot(rawMessageId: string): Promise<void> {
    if (this.slotsInUse < this.maxConcurrent) {
      this.slotsInUse += 1;
      return Promise.resolve();
    }
    this.logger.warn(
      JSON.stringify({
        event: 'processing_lock_slot_wait',
        rawMessageId,
        inUse: this.slotsInUse,
        maxConcurrent: this.maxConcurrent,
        waiting: this.slotWaiters.length + 1,
      }),
    );
    return new Promise<void>((resolve) => {
      this.slotWaiters.push(() => {
        this.slotsInUse += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.slotsInUse -= 1;
    const next = this.slotWaiters.shift();
    if (next) {
      next();
    }
  }

  private async withPostgresLock<T>(
    rawMessageId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    if (!this.lockPool) {
      return work();
    }
    const key = rawMessageProcessingLockKey(rawMessageId);
    const client = await this.lockPool.connect();
    // A connection whose lock state is unknown (lock or unlock query failed)
    // is destroyed, never returned to the pool: it could still hold the
    // session lock and block every later run of this message.
    let releaseError: Error | undefined;
    try {
      try {
        await acquireAdvisorySessionLock(client, key);
      } catch (error) {
        releaseError = asError(error);
        throw error;
      }
      try {
        return await work();
      } finally {
        try {
          await releaseAdvisorySessionLock(client, key);
        } catch (error) {
          releaseError = asError(error);
          this.logger.error(
            JSON.stringify({
              event: 'raw_message_lock_unlock_failed',
              rawMessageId,
              error: releaseError.message,
            }),
          );
        }
      }
    } finally {
      client.release(releaseError);
    }
  }

  private async withProcessLock<T>(
    rawMessageId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const previous = this.tails.get(rawMessageId) ?? Promise.resolve();
    let release!: () => void;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => done);
    this.tails.set(rawMessageId, tail);
    await previous.catch(() => undefined);
    try {
      return await work();
    } finally {
      release();
      // The last holder of a message removes its queue entry; a later
      // caller already chained behind `tail` and replaced it.
      if (this.tails.get(rawMessageId) === tail) {
        this.tails.delete(rawMessageId);
      }
    }
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
