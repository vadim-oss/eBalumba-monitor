import { Injectable } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import {
  MovementDirection,
  ThreatEndReason,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { ConfidenceService } from './confidence.service';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import {
  confirmingEvidenceOf,
  independentSourceConfidences,
} from './confirming-threat-evidence';
import { laterOf } from './evidence-time';
import { threatEventStateMachine } from './event-state-machine';
import { ThreatEventScopeKey } from './event-key.builder';
import { firstReturningRow, toThreatEvent } from './event-row';

export interface EvidenceRefresh {
  /** Statuses the row may have for the update to apply (all must be able to become ACTIVE). */
  fromStatuses: readonly ThreatStatus[];
  /** Moves the event to a new scope (reroute). */
  scope?: ThreatEventScopeKey;
}

const SOURCE_MESSAGE_RETRACTION_END_REASONS: ReadonlySet<string> = new Set([
  ThreatEndReason.SOURCE_MESSAGE_EDITED,
  ThreatEndReason.SOURCE_MESSAGE_DELETED,
  ThreatEndReason.REPROCESSED,
]);

/**
 * Evidence side of aggregation: attaches a Signal to a ThreatEvent as
 * evidence, copies evidence between events, and folds the evidence into the
 * event row (last evidence time, independent-source confidence, movement
 * direction, version). All methods run inside the caller's transaction.
 */
@Injectable()
export class EvidenceMerger {
  constructor(private readonly confidence: ConfidenceService) {}

  /**
   * Inserts evidence with ON CONFLICT DO NOTHING (`orIgnore`) so a
   * unique(threat_event_id, signal_id) collision does not abort the
   * surrounding transaction. The same END Signal may still attach to
   * several events; the same pair is ignored on retry.
   */
  async attach(
    manager: EntityManager,
    event: ThreatEvent,
    signal: Signal,
  ): Promise<boolean> {
    let sourceId = signal.rawMessage?.sourceId ?? '';
    if (!sourceId) {
      const loaded = await manager.getRepository(Signal).findOne({
        where: { id: signal.id },
        relations: { rawMessage: true },
      });
      sourceId = loaded?.rawMessage?.sourceId ?? 'unknown';
    }
    const result = await manager
      .createQueryBuilder()
      .insert()
      .into(ThreatEventEvidence)
      .values({ threatEventId: event.id, signalId: signal.id, sourceId })
      .orIgnore()
      .returning('id')
      .execute();
    return firstReturningRow(result.raw) != null;
  }

  /** Re-attaches every evidence Signal of `source` to `target` (reroute merge). */
  async copyEvidence(
    manager: EntityManager,
    source: ThreatEvent,
    target: ThreatEvent,
  ): Promise<void> {
    const rows = await manager
      .getRepository(ThreatEventEvidence)
      .find({ where: { threatEventId: source.id } });
    for (const row of rows) {
      const signal = await manager
        .getRepository(Signal)
        .findOne({ where: { id: row.signalId } });
      if (signal) {
        await this.attach(manager, target, signal);
      }
    }
  }

  /**
   * Evidence that still means "this Signal is already aggregated". An event
   * closed because its source message was edited or deleted belongs to an
   * earlier version of that message: a Signal revived by a later edit (same
   * claim fingerprint) must aggregate again instead of staying attached only
   * to that ENDED event. Evidence to any other event (open, or ended by TTL,
   * END or official all-clear) keeps aggregation idempotent.
   */
  async currentEvidenceOf(
    manager: EntityManager,
    signalId: string,
  ): Promise<ThreatEventEvidence | null> {
    const rows = await manager
      .getRepository(ThreatEventEvidence)
      .find({ where: { signalId } });
    if (rows.length === 0) {
      return null;
    }
    const eventIds = [...new Set(rows.map((row) => row.threatEventId))];
    const events = await manager
      .getRepository(ThreatEvent)
      .find({ where: { id: In(eventIds) } });
    const superseded = new Set(
      events.filter(isEndedBySourceMessageRetraction).map((event) => event.id),
    );
    return rows.find((row) => !superseded.has(row.threatEventId)) ?? null;
  }

  /** Events that the live `threatType` Signals of one raw message are evidence for. */
  async eventsOfMessage(
    manager: EntityManager,
    rawMessageId: string,
    threatType: ThreatType,
  ): Promise<ThreatEvent[]> {
    const signals = await manager
      .getRepository(Signal)
      .find({ where: { rawMessageId } });
    const live = signals.filter(
      (item) => item.retractedAt == null && item.threatType === threatType,
    );
    const rows = await Promise.all(
      live.map((item) =>
        manager
          .getRepository(ThreatEventEvidence)
          .find({ where: { signalId: item.id } }),
      ),
    );
    const eventIds = [...new Set(rows.flat().map((row) => row.threatEventId))];
    if (eventIds.length === 0) {
      return [];
    }
    return manager
      .getRepository(ThreatEvent)
      .find({ where: { id: In(eventIds) } });
  }

  /**
   * Folds the event's evidence into the row and makes it ACTIVE: last
   * evidence time, confidence over independent sources, version + 1, the
   * signal's movement direction when it has one, and optionally a new scope.
   * Returns null when the row has none of `fromStatuses` any more.
   */
  async refreshEvent(
    manager: EntityManager,
    event: ThreatEvent,
    signal: Signal,
    evidenceAt: Date,
    refresh: EvidenceRefresh,
  ): Promise<ThreatEvent | null> {
    threatEventStateMachine.assertTransition(
      event.status,
      ThreatStatus.ACTIVE,
      event.id,
    );
    const statuses = threatEventStateMachine.guardSources(
      refresh.fromStatuses,
      ThreatStatus.ACTIVE,
    );
    const confidences = await this.independentConfidences(manager, event.id);
    const result = await manager
      .createQueryBuilder()
      .update(ThreatEvent)
      .set({
        lastEvidenceAt: laterOf(event.lastEvidenceAt, evidenceAt),
        confidence: this.confidence.calculateEventConfidence(confidences),
        version: () => '"version" + 1',
        status: ThreatStatus.ACTIVE,
        updatedAt: () => 'NOW()',
        ...(refresh.scope ?? {}),
        ...directionPatch(signal.movementDirection),
      })
      .where('id = :id AND status IN (:...statuses)', {
        id: event.id,
        statuses,
      })
      .returning('*')
      .execute();
    const row = firstReturningRow(result.raw);
    return row ? toThreatEvent(row) : null;
  }

  private async independentConfidences(
    manager: EntityManager,
    eventId: string,
  ): Promise<number[]> {
    const rows = await manager
      .getRepository(ThreatEventEvidence)
      .find({ where: { threatEventId: eventId } });
    if (rows.length === 0) {
      return [];
    }
    const related = await manager.getRepository(Signal).find({
      where: { id: In(rows.map((row) => row.signalId)) },
      relations: { rawMessage: true },
    });
    return independentSourceConfidences(confirmingEvidenceOf(rows, related));
  }
}

function directionPatch(
  movementDirection: MovementDirection | null | undefined,
): { movementDirection: MovementDirection } | Record<string, never> {
  return movementDirection ? { movementDirection } : {};
}

function isEndedBySourceMessageRetraction(event: ThreatEvent): boolean {
  return (
    event.status === ThreatStatus.ENDED &&
    event.endReason != null &&
    SOURCE_MESSAGE_RETRACTION_END_REASONS.has(event.endReason)
  );
}
