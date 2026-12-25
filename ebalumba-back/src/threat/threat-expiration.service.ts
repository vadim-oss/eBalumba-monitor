import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { BackgroundWorker } from '../common/bootstrap/bootstrap-phase';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { ThreatStatus } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { SseService } from '../delivery/sse.service';
import { serializeError } from '../common/logging/error-serialize';
import { assertThreatTypeTtlConfigs } from './threat-ttl';
import { threatEventStateMachine } from './event-state-machine';
import { PeriodicWorker } from '../common/periodic-worker';
import {
  parseReturningRows,
  THREAT_EVENT_RETURNING_COLUMNS,
  toThreatEvent,
} from './event-row';

export const EXPIRE_ACTIVE_THREATS_SQL = `
WITH due AS (
  SELECT id
  FROM threat_events
  WHERE status = $2
    AND last_evidence_at + (ttl_minutes * INTERVAL '1 minute') <= NOW()
  FOR UPDATE SKIP LOCKED
)
UPDATE threat_events AS event
SET
  status = $1,
  version = event.version + 1,
  updated_at = NOW()
FROM due
WHERE event.id = due.id
  AND event.status = $2
  AND event.last_evidence_at + (event.ttl_minutes * INTERVAL '1 minute') <= NOW()
RETURNING${THREAT_EVENT_RETURNING_COLUMNS}
`;

@Injectable()
export class ThreatExpirationService
  implements BackgroundWorker, OnModuleDestroy
{
  private readonly logger = new Logger(ThreatExpirationService.name);
  private readonly worker = new PeriodicWorker(() => this.expirationPass());

  constructor(
    @InjectRepository(ThreatEvent)
    private readonly events: Repository<ThreatEvent>,
    @InjectRepository(ThreatTypeConfig)
    private readonly typeConfigs: Repository<ThreatTypeConfig>,
    private readonly sse: SseService,
    private readonly appConfig: AppConfig,
  ) {}

  readonly workerName = 'threat-expiration';

  /**
   * Refuses to start when a threat type lacks a TTL, then runs one pass at
   * once (events that went stale while the process was down) and schedules
   * the periodic pass.
   */
  async start(): Promise<boolean> {
    await this.assertTtlConfigs();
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
      for (const event of expired) {
        await this.publishExpired(event);
      }
      const summary = JSON.stringify({
        event: 'threat_expiration_completed',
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
          event: 'threat_expiration_failed',
          error: serializeError(error),
        }),
      );
    }
  }

  private async assertTtlConfigs(): Promise<void> {
    const configs = await this.typeConfigs.find();
    assertThreatTypeTtlConfigs(configs);
  }

  private async expireDueEvents(): Promise<ThreatEvent[]> {
    const [expiring] = threatEventStateMachine.guardSources(
      [ThreatStatus.ACTIVE],
      ThreatStatus.STALE,
    );
    const result: unknown = await this.events.query(EXPIRE_ACTIVE_THREATS_SQL, [
      ThreatStatus.STALE,
      expiring,
    ]);
    return parseReturningRows(result, toThreatEvent, this.logger);
  }

  private async publishExpired(event: ThreatEvent): Promise<void> {
    try {
      await this.sse.publishThreatUpdated(event);
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'threat_expiration_publish_failed',
          threatEventId: event.id,
          error: serializeError(error),
        }),
      );
    }
  }
}
