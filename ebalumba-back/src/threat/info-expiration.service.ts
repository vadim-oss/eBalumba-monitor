import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { BackgroundWorker } from '../common/bootstrap/bootstrap-phase';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InfoEvent } from './entities/info-event.entity';
import { InfoEventStatus } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { SseService } from '../delivery/sse.service';
import { serializeError } from '../common/logging/error-serialize';
import {
  INFO_EVENT_RETURNING_COLUMNS,
  parseReturningRows,
  toInfoEvent,
} from './event-row';
import { PeriodicWorker } from '../common/periodic-worker';

export const EXPIRE_ACTIVE_INFO_SQL = `
WITH due AS (
  SELECT id
  FROM info_events
  WHERE status = $2
    AND expires_at <= NOW()
  FOR UPDATE SKIP LOCKED
)
UPDATE info_events AS event
SET
  status = $1,
  version = event.version + 1,
  updated_at = NOW()
FROM due
WHERE event.id = due.id
  AND event.status = $2
  AND event.expires_at <= NOW()
RETURNING${INFO_EVENT_RETURNING_COLUMNS}
`;

@Injectable()
export class InfoExpirationService
  implements BackgroundWorker, OnModuleDestroy
{
  private readonly logger = new Logger(InfoExpirationService.name);
  private readonly worker = new PeriodicWorker(() => this.expirationPass());

  constructor(
    @InjectRepository(InfoEvent)
    private readonly events: Repository<InfoEvent>,
    private readonly sse: SseService,
    private readonly appConfig: AppConfig,
  ) {}

  readonly workerName = 'info-expiration';

  /** Runs one pass at once, then schedules the periodic pass. */
  async start(): Promise<boolean> {
    await this.runExpirationPass();
    this.worker.schedule(this.appConfig.threatExpiration.checkIntervalMs());
    return true;
  }

  onModuleDestroy(): void {
    this.worker.stop();
  }

  runExpirationPass(): Promise<void> {
    return this.worker.run();
  }

  private async expirationPass(): Promise<void> {
    const startedAt = Date.now();
    try {
      const expired = await this.expireDueEvents();
      const results = await Promise.allSettled(
        expired.map((event) => this.publishExpired(event)),
      );
      results.forEach((result, index) => {
        const event = expired[index];
        if (result.status !== 'rejected' || !event) {
          return;
        }
        this.logger.error(
          JSON.stringify({
            event: 'info_expiration_publish_failed',
            infoEventId: event.id,
            error: serializeError(result.reason),
          }),
        );
      });
      const summary = JSON.stringify({
        event: 'info_expiration_completed',
        expiredCount: expired.length,
        durationMs: Date.now() - startedAt,
      });
      if (expired.length > 0) {
        this.logger.log(summary);
      } else {
        this.logger.debug(summary);
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'info_expiration_failed',
          error: serializeError(error),
        }),
      );
    }
  }

  private async expireDueEvents(): Promise<InfoEvent[]> {
    const result: unknown = await this.events.query(EXPIRE_ACTIVE_INFO_SQL, [
      InfoEventStatus.EXPIRED,
      InfoEventStatus.ACTIVE,
    ]);
    return parseReturningRows(result, toInfoEvent, this.logger);
  }

  private async publishExpired(event: InfoEvent): Promise<void> {
    await this.sse.publishInfoUpdated(event);
  }
}
