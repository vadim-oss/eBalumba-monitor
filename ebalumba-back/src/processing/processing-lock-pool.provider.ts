import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  Provider,
} from '@nestjs/common';
import { Pool } from 'pg';
import { AppConfig } from '../common/config/app-config.service';
import { redactSecretsInText } from '../common/logging/redact-sensitive';
import {
  PROCESSING_LOCK_POOL,
  PROCESSING_LOCK_POOL_APP_NAME,
  type ProcessingLockPool,
} from './raw-message-processing-lock';

type ErrorEmitter = {
  on(event: 'error', listener: (error: Error) => void): unknown;
};

/**
 * Logs (redacted) the errors an idle pooled client emits, for example when
 * PostgreSQL restarts. `pg` already removes the broken client from the pool;
 * without a listener the `error` event would crash the process.
 */
export function logIdleClientErrors(pool: ErrorEmitter, logger: Logger): void {
  pool.on('error', (error) => {
    logger.error(
      JSON.stringify({
        event: 'processing_lock_pool_idle_client_error',
        error: redactSecretsInText(error.message),
      }),
    );
  });
}

/**
 * Dedicated `pg` pool for the PostgreSQL advisory locks of
 * `RawMessageProcessingLock`, sized to the processing concurrency cap. A
 * `pg` pool opens no connection until asked, so building it does no work.
 */
export const processingLockPoolProvider: Provider = {
  provide: PROCESSING_LOCK_POOL,
  inject: [AppConfig],
  useFactory: (appConfig: AppConfig): ProcessingLockPool => {
    const pool = new Pool({
      host: appConfig.db.host(),
      port: appConfig.db.port(),
      user: appConfig.db.user(),
      password: appConfig.db.password(),
      database: appConfig.db.name(),
      max: appConfig.processing.maxConcurrent(),
      application_name: PROCESSING_LOCK_POOL_APP_NAME,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
    logIdleClientErrors(pool, new Logger('ProcessingLockPool'));
    return pool;
  },
};

/** Owner of the lock pool: closes it when the processing module shuts down. */
@Injectable()
export class ProcessingLockPoolCloser implements OnModuleDestroy {
  constructor(
    @Inject(PROCESSING_LOCK_POOL)
    private readonly lockPool: ProcessingLockPool,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.lockPool.end?.();
  }
}
