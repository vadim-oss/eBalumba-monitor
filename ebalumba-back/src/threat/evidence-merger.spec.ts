import {
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatEndReason,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { ConfidenceService } from './confidence.service';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { IllegalThreatStatusTransitionError } from './event-state-machine';
import { EvidenceMerger } from './evidence-merger';

const T0 = new Date('2026-10-06T12:00:00.000Z');
const T1 = new Date('2026-10-06T12:05:00.000Z');

function event(overrides: Partial<ThreatEvent> = {}): ThreatEvent {
  return {
    id: 'event-1',
    threatType: ThreatType.STORM_TORNADO,
    status: ThreatStatus.ACTIVE,
    scopeType: ThreatScope.COMMUNITY,
    communityId: 'riverton',
    stateId: 'northfield',
    confidence: 0.3,
    startedAt: T0,
    lastEvidenceAt: T0,
    updatedAt: T0,
    createdAt: T0,
    version: 1,
    ttlMinutes: 45,
    ...overrides,
  } as ThreatEvent;
}

function signal(id: string, sourceId: string, confidence: number): Signal {
  return {
    id,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_TORNADO,
    totalConfidence: confidence,
    retractedAt: null,
    rawMessage: { sourceId, publishedAt: T0 },
    movementDirection: MovementDirection.NORTH,
  } as unknown as Signal;
}

/** Minimal transaction manager: evidence/event/signal stores plus one recorded UPDATE. */
function harness(input: {
  evidence?: Array<
    Pick<ThreatEventEvidence, 'id' | 'threatEventId' | 'signalId'> & {
      sourceId?: string;
    }
  >;
  events?: ThreatEvent[];
  signals?: Signal[];
}) {
  const evidence = [...(input.evidence ?? [])];
  const updates: Array<{ patch: Record<string, unknown>; params: unknown }> =
    [];
  const ids = (where: { id?: { _value?: unknown } } | undefined): string[] =>
    (where?.id?._value as string[] | undefined) ?? [];
  const repositories = new Map<unknown, unknown>([
    [
      ThreatEventEvidence,
      {
        find: async ({ where }: { where: Partial<ThreatEventEvidence> }) =>
          evidence.filter(
            (row) =>
              (!where.signalId || row.signalId === where.signalId) &&
              (!where.threatEventId ||
                row.threatEventId === where.threatEventId),
          ),
      },
    ],
    [
      ThreatEvent,
      {
        find: async ({ where }: { where: { id?: { _value?: unknown } } }) =>
          (input.events ?? []).filter((row) => ids(where).includes(row.id)),
      },
    ],
    [
      Signal,
      {
        find: async ({ where }: { where: { id?: { _value?: unknown } } }) =>
          (input.signals ?? []).filter((row) => ids(where).includes(row.id)),
        findOne: async () => null,
      },
    ],
  ]);
  const write = {
    patch: {} as Record<string, unknown>,
    values: {} as Record<string, unknown>,
    update: () => write,
    insert: () => write,
    into: () => write,
    orIgnore: () => write,
    set(patch: Record<string, unknown>) {
      write.patch = patch;
      return write;
    },
    where(_sql: string, params: Record<string, unknown>) {
      updates.push({ patch: write.patch, params });
      return write;
    },
    returning: () => write,
    execute: async () => ({
      // The database evaluates the SQL expressions of the patch (NOW()).
      raw: [{ ...event(), ...write.patch, updatedAt: new Date(), version: 2 }],
    }),
  };
  const manager = {
    getRepository: (entity: unknown) => repositories.get(entity),
    createQueryBuilder: () => write,
  };
  return {
    merger: new EvidenceMerger(new ConfidenceService()),
    manager: manager as never,
    updates,
  };
}

describe('EvidenceMerger', () => {
  describe('refreshEvent', () => {
    it('recomputes confidence over independent sources and keeps the event ACTIVE', async () => {
      const signals = [
        signal('s1', 'source-a', 0.5),
        signal('s2', 'source-b', 0.5),
      ];
      const { merger, manager, updates } = harness({
        evidence: [
          {
            id: 'e1',
            threatEventId: 'event-1',
            signalId: 's1',
            sourceId: 'source-a',
          },
          {
            id: 'e2',
            threatEventId: 'event-1',
            signalId: 's2',
            sourceId: 'source-b',
          },
        ],
        signals,
      });

      const refreshed = await merger.refreshEvent(
        manager,
        event(),
        signals[1],
        T1,
        { fromStatuses: [ThreatStatus.ACTIVE] },
      );

      expect(refreshed?.status).toBe(ThreatStatus.ACTIVE);
      expect(updates[0].patch).toMatchObject({
        status: ThreatStatus.ACTIVE,
        lastEvidenceAt: T1,
        confidence: 0.75,
        movementDirection: MovementDirection.NORTH,
      });
      expect(updates[0].params).toEqual({
        id: 'event-1',
        statuses: [ThreatStatus.ACTIVE],
      });
    });

    it('writes the new scope when the event is moved', async () => {
      const { merger, manager, updates } = harness({});
      const scope = {
        scopeType: ThreatScope.STATE,
        countryId: 'arcadia',
        stateId: 'lakeshire',
        communityId: null,
        districtId: null,
      };

      await merger.refreshEvent(manager, event(), signal('s1', 'a', 0.5), T1, {
        fromStatuses: [ThreatStatus.ACTIVE],
        scope,
      });

      expect(updates[0].patch).toMatchObject(scope);
    });

    it.each([ThreatStatus.STALE, ThreatStatus.ENDED])(
      'refuses to revive a %s event',
      async (status) => {
        const { merger, manager, updates } = harness({});
        await expect(
          merger.refreshEvent(
            manager,
            event({ status }),
            signal('s1', 'a', 0.5),
            T1,
            { fromStatuses: [ThreatStatus.ACTIVE] },
          ),
        ).rejects.toBeInstanceOf(IllegalThreatStatusTransitionError);
        expect(updates).toHaveLength(0);
      },
    );

    it('refuses a guard that lists STALE as a source of ACTIVE', async () => {
      const { merger, manager } = harness({});
      await expect(
        merger.refreshEvent(manager, event(), signal('s1', 'a', 0.5), T1, {
          fromStatuses: [ThreatStatus.ACTIVE, ThreatStatus.STALE],
        }),
      ).rejects.toBeInstanceOf(IllegalThreatStatusTransitionError);
    });
  });

  describe('currentEvidenceOf', () => {
    it('ignores evidence on events ended by a source-message retraction', async () => {
      const { merger, manager } = harness({
        evidence: [{ id: 'e1', threatEventId: 'old', signalId: 's1' }],
        events: [
          event({
            id: 'old',
            status: ThreatStatus.ENDED,
            endReason: ThreatEndReason.SOURCE_MESSAGE_EDITED,
          }),
        ],
      });
      await expect(merger.currentEvidenceOf(manager, 's1')).resolves.toBeNull();
    });

    it('keeps evidence on events ended for any other reason', async () => {
      const { merger, manager } = harness({
        evidence: [{ id: 'e1', threatEventId: 'ttl', signalId: 's1' }],
        events: [
          event({
            id: 'ttl',
            status: ThreatStatus.ENDED,
            endReason: ThreatEndReason.EXPLICIT_SIGNAL,
          }),
        ],
      });
      await expect(merger.currentEvidenceOf(manager, 's1')).resolves.toEqual({
        id: 'e1',
        threatEventId: 'ttl',
        signalId: 's1',
      });
    });
  });
});
