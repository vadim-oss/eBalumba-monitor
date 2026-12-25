import { EntityManager, Repository } from 'typeorm';
import { ThreatStatus, ThreatType } from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { EventKeyBuilder, EventMatchPurpose } from './event-key.builder';
import {
  CLOSEABLE_STATUSES,
  threatEventStateMachine,
} from './event-state-machine';
import { EvidenceMerger } from './evidence-merger';

/**
 * Statuses a START/UPDATE may join: every status that may become ACTIVE.
 * STALE is never joined. Within ACTIVE, `findOpenEvents` also requires the
 * event's TTL not to have run out at the signal's evidence time, so a signal
 * that arrives before the expiration pass ran (a Telegram backfill at boot)
 * opens a new event instead of reviving one that already expired.
 */
const JOINABLE_STATUSES = threatEventStateMachine.sourcesOf(
  ThreatStatus.ACTIVE,
);

export function lockEventForUpdate(
  manager: EntityManager,
  eventId: string,
): Promise<ThreatEvent | null> {
  return manager
    .createQueryBuilder(ThreatEvent, 'event')
    .setLock('pessimistic_write')
    .where('event.id = :id', { id: eventId })
    .getOne();
}

/**
 * Events matching the signal's identity, newest evidence first. `at` is the
 * signal's evidence time for a merge and the END's publication time for an
 * END. A merge considers the joinable (ACTIVE) events whose TTL has not run
 * out at `at` (`lastEvidenceAt + ttlMinutes > at`) and returns at most one.
 * An END considers the closeable (ACTIVE and STALE) events that started no
 * later than `at`, so an END published before an event's first evidence
 * leaves that event alone.
 */
export async function findOpenEvents(
  events: Repository<ThreatEvent>,
  signal: Signal,
  purpose: EventMatchPurpose,
  at: Date,
): Promise<ThreatEvent[]> {
  const qb = events
    .createQueryBuilder('event')
    .where('event.status IN (:...statuses)', {
      statuses: purpose === 'merge' ? JOINABLE_STATUSES : CLOSEABLE_STATUSES,
    });
  if (purpose === 'merge') {
    qb.andWhere(
      "event.lastEvidenceAt + (event.ttlMinutes * INTERVAL '1 minute') > :evidenceAt",
      { evidenceAt: at },
    );
  } else {
    qb.andWhere('event.startedAt <= :endPublishedAt', { endPublishedAt: at });
  }
  if (
    purpose === 'merge' ||
    (signal.threatType && signal.threatType !== ThreatType.UNKNOWN)
  ) {
    qb.andWhere('event.threatType = :type', { type: signal.threatType });
  }
  qb.orderBy('event.lastEvidenceAt', 'DESC');
  EventKeyBuilder.applyMatchFilter(qb, signal, purpose);
  if (purpose === 'merge') {
    const first = await qb.getOne();
    return first ? [first] : [];
  }
  return qb.getMany();
}

/**
 * Attaches the signal to a locked open event and refreshes the event. Null
 * when the signal is already evidence of it; throws when the locked row is
 * not open any more.
 */
export async function appendToLockedEvent(
  evidence: EvidenceMerger,
  manager: EntityManager,
  target: { event: ThreatEvent; signal: Signal; evidenceAt: Date },
): Promise<ThreatEvent | null> {
  const { event, signal, evidenceAt } = target;
  if (!(await evidence.attach(manager, event, signal))) {
    return null;
  }
  const updated = await evidence.refreshEvent(
    manager,
    event,
    signal,
    evidenceAt,
    { fromStatuses: JOINABLE_STATUSES },
  );
  if (!updated) {
    throw new Error(
      `Failed to append evidence to ThreatEvent ${event.id}: row is not open`,
    );
  }
  return updated;
}
