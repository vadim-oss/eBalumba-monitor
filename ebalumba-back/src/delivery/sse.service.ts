import {
  Injectable,
  Logger,
  MessageEvent,
  OnModuleDestroy,
} from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { InfoEvent } from '../threat/entities/info-event.entity';
import { PublicOfficialAlert } from '../official-alert/official-alert-public';
import { SSE_STATS_INTERVAL_MS, SseSessionStats } from './sse-session-stats';

/** Interval of the `heartbeat` event that keeps idle connections open. */
export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;

export type StreamEventType =
  'threat.updated' | 'official-alert.updated' | 'info.updated' | 'heartbeat';

/** One live event as the stream sends it (`MessageEvent` fields). */
export interface StreamEvent {
  id: string;
  type: StreamEventType;
  data: Record<string, unknown>;
}

/**
 * In-process fan-out of live events to the SSE subscribers. Nothing runs
 * until the first client subscribes: each subscription owns its heartbeat
 * timer, and the session statistics are logged every
 * `SSE_STATS_INTERVAL_MS` from the first subscription on. All timers are
 * unref'd and cleared on unsubscribe or shutdown.
 */
@Injectable()
export class SseService implements OnModuleDestroy {
  private readonly logger = new Logger(SseService.name);
  private readonly events = new Subject<StreamEvent>();
  private readonly sessions = new SseSessionStats();
  private statsTimer: ReturnType<typeof setInterval> | null = null;

  onModuleDestroy(): void {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
      this.logSessionSnapshot();
    }
    this.events.complete();
  }

  stream(lastEventId?: string): Observable<MessageEvent> {
    const reconnect = Boolean(lastEventId?.trim());
    return new Observable((subscriber) => {
      this.startStatsLog();
      const session = this.sessions.open({ reconnect });
      const heartbeat = setInterval(() => {
        subscriber.next({
          id: `hb:${Date.now()}`,
          type: 'heartbeat',
          data: {},
        });
      }, SSE_HEARTBEAT_INTERVAL_MS);
      heartbeat.unref?.();
      const inner = this.events.asObservable().subscribe({
        next: (event) => subscriber.next(event),
        error: (error: unknown) => {
          this.sessions.close(session, 'error');
          subscriber.error(error);
        },
        complete: () => {
          this.sessions.close(session, 'complete');
          subscriber.complete();
        },
      });
      return () => {
        clearInterval(heartbeat);
        this.sessions.close(session, 'client_disconnect');
        inner.unsubscribe();
      };
    });
  }

  async publishThreatUpdated(event: ThreatEvent): Promise<void> {
    if (!isPublishableEvent(event)) {
      this.logger.error(
        JSON.stringify({
          event: 'invalid_threat_sse_event',
          threatEventId: event.id ?? null,
          version: event.version ?? null,
        }),
      );
      return;
    }
    const payload: StreamEvent = {
      id: `${event.id}:${event.version}`,
      type: 'threat.updated',
      data: {
        eventId: event.id,
        eventVersion: event.version,
        threatType: event.threatType,
        status: event.status,
        scopeType: event.scopeType,
        countryId: event.countryId ?? null,
        stateId: event.stateId,
        communityId: event.communityId,
        confidence: event.confidence,
        movementDirection: event.movementDirection ?? null,
      },
    };
    this.events.next(payload);
    this.logger.log(
      JSON.stringify({
        event: 'event_changed',
        threatEventId: event.id,
        version: event.version,
        status: event.status,
      }),
    );
  }

  async publishInfoUpdated(event: InfoEvent): Promise<void> {
    if (!isPublishableEvent(event)) {
      this.logger.error(
        JSON.stringify({
          event: 'invalid_info_sse_event',
          infoEventId: event.id ?? null,
          version: event.version ?? null,
        }),
      );
      return;
    }
    const payload: StreamEvent = {
      id: `${event.id}:${event.version}`,
      type: 'info.updated',
      data: {
        eventId: event.id,
        eventVersion: event.version,
        status: event.status,
        horizon: event.horizon,
        scopeType: event.scopeType,
        countryId: event.countryId,
        stateId: event.stateId,
      },
    };
    this.events.next(payload);
    this.logger.log(
      JSON.stringify({
        event: 'info_event_changed',
        infoEventId: event.id,
        version: event.version,
        status: event.status,
      }),
    );
  }

  async publishOfficialAlertUpdated(alert: PublicOfficialAlert): Promise<void> {
    const payload: StreamEvent = {
      id: `${alert.id}:${alert.version}`,
      type: 'official-alert.updated',
      data: {
        id: alert.id,
        alertType: alert.alertType,
        alertLevel: alert.alertLevel,
        active: alert.active,
        activeAlerts: alert.activeAlerts,
        paintTargetRegionIds: alert.paintTargetRegionIds,
        coverage: alert.coverage,
        color: alert.color,
        label: alert.label,
        updatedAt: alert.updatedAt,
        eventVersion: alert.version,
      },
    };
    this.events.next(payload);
    this.logger.debug(
      JSON.stringify({
        event: 'official_alert_sse_published',
        id: alert.id,
        version: alert.version,
        active: alert.active,
      }),
    );
  }

  private startStatsLog(): void {
    if (this.statsTimer) {
      return;
    }
    this.statsTimer = setInterval(() => {
      this.logSessionSnapshot();
    }, SSE_STATS_INTERVAL_MS);
    this.statsTimer.unref?.();
  }

  private logSessionSnapshot(): void {
    this.logger.log(
      JSON.stringify(this.sessions.consume(SSE_STATS_INTERVAL_MS)),
    );
  }
}

function isPublishableEvent(event: { id: string; version: number }): boolean {
  return (
    typeof event.id === 'string' &&
    event.id.trim().length > 0 &&
    Number.isInteger(event.version) &&
    event.version > 0
  );
}
