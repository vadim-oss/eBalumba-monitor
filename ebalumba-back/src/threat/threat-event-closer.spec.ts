import { ThreatEndReason, ThreatStatus, ThreatType } from '../common/enums';
import { ThreatEvent } from './entities/threat-event.entity';
import { IllegalThreatStatusTransitionError } from './event-state-machine';
import { endThreatEvent } from './threat-event-closer';

function event(status: ThreatStatus): ThreatEvent {
  return {
    id: 'event-1',
    threatType: ThreatType.STORM_TORNADO,
    status,
  } as ThreatEvent;
}

function updatingManager(returned: unknown[]) {
  const calls: Array<{ patch: Record<string, unknown>; params: unknown }> = [];
  const write = {
    patch: {} as Record<string, unknown>,
    update: () => write,
    set: (patch: Record<string, unknown>) => {
      write.patch = patch;
      return write;
    },
    where: (_sql: string, params: unknown) => {
      calls.push({ patch: write.patch, params });
      return write;
    },
    returning: () => write,
    execute: async () => ({ raw: returned }),
  };
  return { manager: { createQueryBuilder: () => write } as never, calls };
}

describe('endThreatEvent', () => {
  const row = {
    id: 'event-1',
    threatType: ThreatType.STORM_TORNADO,
    status: ThreatStatus.ENDED,
    scopeType: 'STATE',
    stateId: 'northfield',
    confidence: 0.5,
    startedAt: new Date(),
    lastEvidenceAt: new Date(),
    updatedAt: new Date(),
    endedAt: new Date(),
    version: 2,
    ttlMinutes: 45,
    endReason: ThreatEndReason.EXPLICIT_SIGNAL,
    createdAt: new Date(),
  };

  it('ends an ACTIVE event guarded by the given source statuses', async () => {
    const { manager, calls } = updatingManager([row]);

    const ended = await endThreatEvent(
      manager,
      event(ThreatStatus.ACTIVE),
      ThreatEndReason.EXPLICIT_SIGNAL,
      [ThreatStatus.ACTIVE, ThreatStatus.STALE],
    );

    expect(ended?.status).toBe(ThreatStatus.ENDED);
    expect(calls).toEqual([
      {
        patch: expect.objectContaining({
          status: ThreatStatus.ENDED,
          endReason: ThreatEndReason.EXPLICIT_SIGNAL,
        }) as unknown,
        params: {
          id: 'event-1',
          statuses: [ThreatStatus.ACTIVE, ThreatStatus.STALE],
        },
      },
    ]);
  });

  it('returns null when the row has left the source statuses', async () => {
    const { manager } = updatingManager([]);
    await expect(
      endThreatEvent(
        manager,
        event(ThreatStatus.STALE),
        ThreatEndReason.SOURCE_MESSAGE_DELETED,
        [ThreatStatus.STALE],
      ),
    ).resolves.toBeNull();
  });

  it('refuses to end an ENDED event without touching the row', async () => {
    const { manager, calls } = updatingManager([row]);
    await expect(
      endThreatEvent(
        manager,
        event(ThreatStatus.ENDED),
        ThreatEndReason.OFFICIAL_ALL_CLEAR,
        [ThreatStatus.ACTIVE],
      ),
    ).rejects.toBeInstanceOf(IllegalThreatStatusTransitionError);
    expect(calls).toHaveLength(0);
  });

  it('refuses a guard that lists a status which may not become ENDED', async () => {
    const { manager, calls } = updatingManager([row]);
    await expect(
      endThreatEvent(
        manager,
        event(ThreatStatus.ACTIVE),
        ThreatEndReason.EXPLICIT_SIGNAL,
        [ThreatStatus.ACTIVE, ThreatStatus.ENDED],
      ),
    ).rejects.toBeInstanceOf(IllegalThreatStatusTransitionError);
    expect(calls).toHaveLength(0);
  });
});
