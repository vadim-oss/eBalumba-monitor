import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import {
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatEndReason,
  ThreatStatus,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { ConfidenceService } from './confidence.service';
import { firstReturningRow, toThreatEvent } from './event-row';
import {
  CLOSEABLE_STATUSES,
  threatEventStateMachine,
} from './event-state-machine';
import { endThreatEvent } from './threat-event-closer';
import {
  confirmingEvidenceOf,
  independentSourceConfidences,
  isRetractableThreatSignal,
  lastEvidenceAtFrom,
  movementDirectionFrom,
} from './confirming-threat-evidence';

/** Statuses whose confidence may be recomputed without a status change. */
const RECOMPUTABLE_EVENT_STATUSES = threatEventStateMachine.updatableInPlace();

@Injectable()
export class ThreatRetractionService {
  private readonly logger = new Logger(ThreatRetractionService.name);

  constructor(
    @InjectRepository(ThreatEvent)
    private readonly events: Repository<ThreatEvent>,
    private readonly confidence: ConfidenceService,
  ) {}

  async retractFromRawMessage(
    rawMessageId: string,
    reason: SignalRetractionReason,
  ): Promise<ThreatEvent[]> {
    return this.events.manager.transaction((manager) =>
      this.retractInTransaction(manager, rawMessageId, reason),
    );
  }

  private async retractInTransaction(
    manager: EntityManager,
    rawMessageId: string,
    reason: SignalRetractionReason,
  ): Promise<ThreatEvent[]> {
    // Lock Signals first, then ThreatEvents by id: the same order as aggregation.
    const lockedSignals = await manager
      .createQueryBuilder(Signal, 'signal')
      .setLock('pessimistic_write')
      .where('signal.rawMessageId = :rawMessageId', { rawMessageId })
      .andWhere('signal.kind = :kind', { kind: SignalKind.THREAT })
      .andWhere('signal.action != :end', { end: ThreatAction.END })
      .andWhere('signal.retractedAt IS NULL')
      .orderBy('signal.id', 'ASC')
      .getMany();
    const active = lockedSignals.filter(isRetractableThreatSignal);
    if (active.length === 0) {
      return [];
    }

    const evidenceRows = await manager.getRepository(ThreatEventEvidence).find({
      where: { signalId: In(active.map((signal) => signal.id)) },
    });
    const eventIds = [
      ...new Set(evidenceRows.map((row) => row.threatEventId)),
    ].sort((left, right) => left.localeCompare(right));

    const lockedEvents =
      eventIds.length === 0
        ? []
        : await manager
            .createQueryBuilder(ThreatEvent, 'event')
            .setLock('pessimistic_write')
            .where('event.id IN (:...eventIds)', { eventIds })
            .orderBy('event.id', 'ASC')
            .getMany();

    const retractedAt = new Date();
    for (const signal of active) {
      signal.retractedAt = retractedAt;
      signal.retractionReason = reason;
      await manager.getRepository(Signal).save(signal);
    }

    const changed: ThreatEvent[] = [];
    for (const event of lockedEvents) {
      const updated = await this.reconcileEvent(manager, event, reason);
      if (updated) {
        changed.push(updated);
      }
    }
    return changed;
  }

  private async reconcileEvent(
    manager: EntityManager,
    event: ThreatEvent,
    reason: SignalRetractionReason,
  ): Promise<ThreatEvent | null> {
    if (threatEventStateMachine.isTerminal(event.status)) {
      return null;
    }

    const rows = await manager.getRepository(ThreatEventEvidence).find({
      where: { threatEventId: event.id },
    });
    const signalIds = [...new Set(rows.map((row) => row.signalId))];
    const related =
      signalIds.length === 0
        ? []
        : await manager.getRepository(Signal).find({
            where: { id: In(signalIds) },
            relations: { rawMessage: true },
          });
    const remaining = confirmingEvidenceOf(rows, related);
    if (remaining.length === 0) {
      if (!threatEventStateMachine.allows(event.status, ThreatStatus.ENDED)) {
        return null;
      }
      return endThreatEvent(
        manager,
        event,
        endReasonFor(reason),
        CLOSEABLE_STATUSES,
      );
    }

    const lastEvidenceAt = lastEvidenceAtFrom(remaining);
    if (!lastEvidenceAt) {
      return null;
    }
    const result = await manager
      .createQueryBuilder()
      .update(ThreatEvent)
      .set({
        confidence: this.confidence.calculateEventConfidence(
          independentSourceConfidences(remaining),
        ),
        lastEvidenceAt,
        movementDirection: movementDirectionFrom(remaining),
        updatedAt: () => 'NOW()',
        version: () => '"version" + 1',
      })
      .where('id = :id AND status IN (:...statuses)', {
        id: event.id,
        statuses: RECOMPUTABLE_EVENT_STATUSES,
      })
      .returning('*')
      .execute();
    const row = firstReturningRow(result.raw);
    if (!row) {
      this.logger.error(
        JSON.stringify({
          event: 'threat_event_retract_update_missed',
          threatEventId: event.id,
        }),
      );
      return null;
    }
    return toThreatEvent(row);
  }
}

const END_REASON_BY_RETRACTION_REASON: Record<
  SignalRetractionReason,
  ThreatEndReason
> = {
  [SignalRetractionReason.SOURCE_MESSAGE_EDITED]:
    ThreatEndReason.SOURCE_MESSAGE_EDITED,
  [SignalRetractionReason.SOURCE_MESSAGE_DELETED]:
    ThreatEndReason.SOURCE_MESSAGE_DELETED,
  [SignalRetractionReason.REPROCESSED]: ThreatEndReason.REPROCESSED,
};

function endReasonFor(reason: SignalRetractionReason): ThreatEndReason {
  return END_REASON_BY_RETRACTION_REASON[reason];
}
