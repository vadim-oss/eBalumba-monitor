import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import type { AppConfig } from '../common/config/app-config.service';
import {
  logIdleClientErrors,
  processingLockPoolProvider,
} from './processing-lock-pool.provider';

const appConfig = {
  db: {
    host: () => '127.0.0.1',
    port: () => 5432,
    user: () => 'user',
    password: () => 'password',
    name: () => 'db',
  },
  processing: { maxConcurrent: () => 2 },
} as unknown as AppConfig;

describe('processing lock pool', () => {
  it('builds a pg pool that listens for idle-client errors', async () => {
    const factory = (
      processingLockPoolProvider as {
        useFactory: (config: AppConfig) => Pool;
      }
    ).useFactory;
    const pool = factory(appConfig);
    try {
      expect(pool.listenerCount('error')).toBe(1);
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      expect(() =>
        pool.emit('error', new Error('terminating connection')),
      ).not.toThrow();
      expect(errorSpy).toHaveBeenCalledTimes(1);
      errorSpy.mockRestore();
    } finally {
      await pool.end();
    }
  });

  it('logs an idle-client error with credentials redacted', () => {
    const emitter = new EventEmitter();
    const logger = new Logger('spec');
    const errorSpy = jest
      .spyOn(logger, 'error')
      .mockImplementation(() => undefined);
    logIdleClientErrors(emitter, logger);

    emitter.emit('error', new Error('reset by peer Bearer abc.def'));

    const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as {
      event: string;
      error: string;
    };
    expect(logged.event).toBe('processing_lock_pool_idle_client_error');
    expect(logged.error).toBe('reset by peer Bearer [redacted]');
  });
});
