import { EntityManager } from 'typeorm';
import { ThreatEndReason, ThreatStatus } from '../common/enums';
import { ThreatEvent } from './entities/threat-event.entity';
import { threatEventStateMachine } from './event-state-machine';
import { firstReturningRow, toThreatEvent } from './event-row';

/**
 * Ends one locked ThreatEvent (status ENDED, ended_at, end reason,
 * version + 1). The row is updated only while it still has one of
 * `fromStatuses`; returns null otherwise. Throws
 * `IllegalThreatStatusTransitionError` when the event's current status or
 * one of `fromStatuses` may not become ENDED.
 */
export async function endThreatEvent(
  manager: EntityManager,
  event: ThreatEvent,
  endReason: ThreatEndReason,
  fromStatuses: readonly ThreatStatus[],
): Promise<ThreatEvent | null> {
  threatEventStateMachine.assertTransition(
    event.status,
    ThreatStatus.ENDED,
    event.id,
  );
  const statuses = threatEventStateMachine.guardSources(
    fromStatuses,
    ThreatStatus.ENDED,
  );
  const result = await manager
    .createQueryBuilder()
    .update(ThreatEvent)
    .set({
      status: ThreatStatus.ENDED,
      endedAt: () => 'NOW()',
      updatedAt: () => 'NOW()',
      version: () => '"version" + 1',
      endReason,
    })
    .where('id = :id AND status IN (:...statuses)', { id: event.id, statuses })
    .returning('*')
    .execute();
  const row = firstReturningRow(result.raw);
  return row ? toThreatEvent(row) : null;
}
