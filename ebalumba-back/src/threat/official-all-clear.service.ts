import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { BackgroundWorker } from '../common/bootstrap/bootstrap-phase';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfig } from '../common/config/app-config.service';
import {
  OfficialAlertType,
  ThreatEndReason,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { SseService } from '../delivery/sse.service';
import { serializeError } from '../common/logging/error-serialize';
import { OfficialAlertService } from '../official-alert/official-alert.service';
import { OfficialAlertTypeLifecycleNotice } from '../official-alert/official-alert-type-changes';
import { OfficialAlertClosingTargets } from '../official-alert/official-alert-coverage';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatOfficialAlertClear } from './entities/threat-official-alert-clear.entity';
import { threatTypesClosedByOfficialAlert } from './official-all-clear-mapping';
import {
  CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL,
  eventMatchesClosingTargets,
  isEligibleOfficialAllClearAge,
  OFFICIAL_ALL_CLEAR_CLOSEABLE_STATUSES,
} from './official-all-clear';
import { parseReturningRows, toThreatEvent } from './event-row';
import { threatEventStateMachine } from './event-state-machine';
import { PeriodicWorker } from '../common/periodic-worker';

@Injectable()
export class ThreatOfficialAllClearService
  implements BackgroundWorker, OnModuleDestroy
{
  private readonly logger = new Logger(ThreatOfficialAllClearService.name);
  private readonly worker = new PeriodicWorker(() => this.allClearPass());
  private lifecycleListenerRegistered = false;

  /**
   * Records the notices and requests a pass without waiting for it: the
   * publisher awaits its listeners inside the serialized official alert
   * upsert, so a webhook delivery must not wait for a whole pass.
   */
  private readonly onTypeLifecycle = async (
    notices: OfficialAlertTypeLifecycleNotice[],
  ): Promise<void> => {
    if (await this.recordNotices(notices)) {
      void this.runAllClearPass();
    }
  };

  constructor(
    @InjectRepository(ThreatEvent)
    private readonly events: Repository<ThreatEvent>,
    @InjectRepository(ThreatOfficialAlertClear)
    private readonly clears: Repository<ThreatOfficialAlertClear>,
    private readonly officialAlerts: OfficialAlertService,
    private readonly sse: SseService,
    private readonly appConfig: AppConfig,
  ) {}

  /**
   * Subscribes to official alert lifecycle notices. The official-alerts
   * bootstrap phase calls it before it starts the provider, not `start()`:
   * the provider starts before the workers phase, and the publisher drops
   * notices that no listener receives, so a clear seen in the startup
   * snapshot would be lost. Idempotent; the first pass belongs to `start()`.
   */
  subscribeToOfficialAlerts(): void {
    if (this.lifecycleListenerRegistered) {
      return;
    }
    this.officialAlerts.registerTypeLifecycleListener(this.onTypeLifecycle);
    this.lifecycleListenerRegistered = true;
  }

  readonly workerName = 'official-all-clear';

  /** Disabled unless THREAT_OFFICIAL_ALL_CLEAR_ENABLED; otherwise one pass at once, then periodic. */
  async start(): Promise<boolean> {
    if (!this.appConfig.officialAllClear.enabled()) {
      return false;
    }
    await this.runAllClearPass();
    this.worker.schedule(this.allClearPassIntervalMs());
    return true;
  }

  onModuleDestroy(): void {
    this.worker.stop();
  }

  /**
   * The all-clear pass shares the expiration cadence
   * (`THREAT_EXPIRATION_CHECK_INTERVAL_SEC`). A notice requests a pass at
   * once (or right after the pass in progress); the periodic pass retries
   * pending clears whose events had evidence too recently
   * (`THREAT_OFFICIAL_ALL_CLEAR_MIN_AGE_SEC` since `last_evidence_at`),
   * the same age-threshold sweep the expiration worker does, so both closing
   * paths react to ageing evidence with the same delay.
   */
  private allClearPassIntervalMs(): number {
    return this.appConfig.threatExpiration.checkIntervalMs();
  }

  /**
   * Records the notices, then waits for a pass that starts after them: the
   * awaited form of the lifecycle listener, for a caller that needs the
   * outcome (the specs drive notices through it). The listener itself only
   * requests the pass, since the publisher awaits it inside the serialized
   * official alert upsert.
   */
  async handleNotices(
    notices: OfficialAlertTypeLifecycleNotice[],
  ): Promise<void> {
    if (await this.recordNotices(notices)) {
      await this.runAllClearPass();
    }
  }

  /**
   * Stores a pending clear per cleared type and drops the pending clear of a
   * type that is active again; false while the feature is disabled.
   */
  private async recordNotices(
    notices: OfficialAlertTypeLifecycleNotice[],
  ): Promise<boolean> {
    if (!this.appConfig.officialAllClear.enabled()) {
      return false;
    }
    for (const notice of notices) {
      if (notice.kind === 'activated') {
        await this.deletePending(
          notice.officialRegionCode,
          notice.officialAlertType,
        );
        continue;
      }
      if (
        threatTypesClosedByOfficialAlert(notice.officialAlertType).length === 0
      ) {
        continue;
      }
      await this.upsertPending(notice);
    }
    return true;
  }

  /** Resolves when a pass that started after this call has finished. */
  runAllClearPass(): Promise<void> {
    if (!this.appConfig.officialAllClear.enabled()) {
      return Promise.resolve();
    }
    return this.worker.request();
  }

  private async allClearPass(): Promise<void> {
    try {
      const pending = await this.clears.find();
      for (const row of pending) {
        try {
          await this.processPending(row);
        } catch (error) {
          this.logger.error(
            JSON.stringify({
              event: 'official_all_clear_pending_failed',
              officialRegionCode: row.officialRegionCode,
              officialAlertType: row.officialAlertType,
              error: serializeError(error),
            }),
          );
        }
      }
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'official_all_clear_pass_failed',
          error: serializeError(error),
        }),
      );
    }
  }

  private async processPending(row: ThreatOfficialAlertClear): Promise<void> {
    const threatTypes = threatTypesClosedByOfficialAlert(row.officialAlertType);
    if (threatTypes.length === 0) {
      await this.clears.remove(row);
      return;
    }
    const targets = await this.officialAlerts.closingTargets(
      row.officialRegionCode,
    );
    if (targets.stateIds.length === 0 && targets.communityIds.length === 0) {
      // A code without closing targets can never close an event.
      this.logger.warn(
        JSON.stringify({
          event: 'official_all_clear_without_targets',
          officialRegionCode: row.officialRegionCode,
          officialAlertType: row.officialAlertType,
        }),
      );
      await this.clears.remove(row);
      return;
    }
    const blocking = await this.officialAlerts.compatibleActiveClosingTargets(
      row.officialAlertType,
    );
    const matching = await this.findCandidates(
      threatTypes,
      targets,
      row.clearedAt,
    );
    const blocked = matching.filter((event) =>
      eventMatchesClosingTargets(event, blocking),
    );
    const candidates = matching.filter(
      (event) => !eventMatchesClosingTargets(event, blocking),
    );

    const now = new Date();
    const minAgeSec = this.appConfig.officialAllClear.minAgeSec();
    const due = candidates.filter((event) =>
      isEligibleOfficialAllClearAge(event.lastEvidenceAt, minAgeSec, now),
    );
    const waiting = candidates.filter(
      (event) =>
        !isEligibleOfficialAllClearAge(event.lastEvidenceAt, minAgeSec, now),
    );

    const closed =
      due.length > 0
        ? await this.closeDueEvents(
            due.map((event) => event.id),
            row.clearedAt,
            minAgeSec,
          )
        : [];
    for (const event of closed) {
      await this.publishClosed(event);
    }

    const stillOpen = due.length > 0 && closed.length < due.length;
    if (waiting.length === 0 && blocked.length === 0 && !stillOpen) {
      await this.clears.remove(row);
    }
  }

  private async findCandidates(
    threatTypes: ThreatType[],
    targets: OfficialAlertClosingTargets,
    clearedAt: Date,
  ): Promise<ThreatEvent[]> {
    if (targets.stateIds.length === 0 && targets.communityIds.length === 0) {
      return [];
    }
    const qb = this.events
      .createQueryBuilder('event')
      .where('event.status IN (:...statuses)', {
        statuses: [...OFFICIAL_ALL_CLEAR_CLOSEABLE_STATUSES],
      })
      .andWhere('event.threatType IN (:...threatTypes)', { threatTypes })
      .andWhere('event.lastEvidenceAt <= :clearedAt', { clearedAt });
    const parts: string[] = [];
    if (targets.communityIds.length > 0) {
      parts.push('event.communityId IN (:...communityIds)');
    }
    if (targets.stateIds.length > 0) {
      parts.push(
        '(event.communityId IS NULL AND event.stateId IN (:...stateIds))',
      );
    }
    qb.andWhere(`(${parts.join(' OR ')})`, {
      communityIds: targets.communityIds,
      stateIds: targets.stateIds,
    });
    return qb.getMany();
  }

  private async closeDueEvents(
    ids: string[],
    officialClearAt: Date,
    minAgeSec: number,
  ): Promise<ThreatEvent[]> {
    if (ids.length === 0) {
      return [];
    }
    const result: unknown = await this.events.query(
      CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL,
      [
        ThreatStatus.ENDED,
        officialClearAt.toISOString(),
        ThreatEndReason.OFFICIAL_ALL_CLEAR,
        ids,
        threatEventStateMachine.guardSources(
          OFFICIAL_ALL_CLEAR_CLOSEABLE_STATUSES,
          ThreatStatus.ENDED,
        ),
        minAgeSec,
      ],
    );
    return parseReturningRows(result, toThreatEvent, this.logger);
  }

  private async publishClosed(event: ThreatEvent): Promise<void> {
    try {
      await this.sse.publishThreatUpdated(event);
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'official_all_clear_publish_failed',
          threatEventId: event.id,
          error: serializeError(error),
        }),
      );
    }
  }

  private async upsertPending(
    notice: OfficialAlertTypeLifecycleNotice,
  ): Promise<void> {
    await this.clears.upsert(
      {
        officialRegionCode: notice.officialRegionCode,
        officialAlertType: notice.officialAlertType,
        clearedAt: notice.at,
      },
      {
        conflictPaths: ['officialRegionCode', 'officialAlertType'],
      },
    );
  }

  private async deletePending(
    officialRegionCode: string,
    officialAlertType: OfficialAlertType,
  ): Promise<void> {
    await this.clears.delete({ officialRegionCode, officialAlertType });
  }
}
