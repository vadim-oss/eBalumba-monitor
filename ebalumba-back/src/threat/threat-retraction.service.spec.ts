import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MovementDirection,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatEndReason,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import {
  confirmingEvidenceOf,
  independentSourceConfidences,
} from './confirming-threat-evidence';
import { ThreatRetractionService } from './threat-retraction.service';
import { AggregationService } from './aggregation.service';
import { ConfidenceService } from './confidence.service';
import { EvidenceMerger } from './evidence-merger';
import { SignalService } from './signal.service';
import { ProcessingState } from '../processing/state/processing-state';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';

const STARTED_AT = new Date('2026-01-01T00:00:00.000Z');
const EVIDENCE_A_AT = new Date('2026-01-01T00:02:00.000Z');
const EVIDENCE_B_AT = new Date('2026-01-01T00:01:00.000Z');
const EVIDENCE_C_AT = new Date('2026-01-01T00:01:30.000Z');

function asIdList(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function inList(value: unknown): string[] {
  if (Array.isArray(value) || typeof value === 'string') {
    return asIdList(value);
  }
  if (value && typeof value === 'object' && '_value' in value) {
    return asIdList(value._value);
  }
  return [];
}

function makeSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: 'signal-a',
    rawMessageId: 'raw-1',
    claimIndex: 0,
    claimFingerprint: 'fp-a',
    evidenceText: 'high winds over Port Aldin',
    relationConfidence: 0.9,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    stateIds: ['state-1'],
    communityIds: ['community-1'],
    settlementIds: [],
    sourceConfidence: 0.8,
    locationConfidence: 0.9,
    threatConfidence: 0.7,
    totalConfidence: 0.5,
    resolutionMethod: ResolutionMethod.RULE,
    reasoningSummary: 'rule match',
    locationResolution: null,
    movementDirection: MovementDirection.NORTH,
    retractedAt: null,
    retractionReason: null,
    createdAt: EVIDENCE_A_AT,
    rawMessage: { sourceId: 'source-1' },
    ...overrides,
  } as Signal;
}

function makeEvent(overrides: Partial<ThreatEvent> = {}): ThreatEvent {
  return {
    id: 'event-1',
    threatType: ThreatType.STORM_WIND,
    status: ThreatStatus.ACTIVE,
    scopeType: ThreatScope.COMMUNITY,
    countryId: null,
    stateId: 'state-1',
    communityId: 'community-1',
    districtId: null,
    confidence: new ConfidenceService().calculateEventConfidence([0.5, 0.4]),
    startedAt: STARTED_AT,
    lastEvidenceAt: EVIDENCE_A_AT,
    updatedAt: EVIDENCE_A_AT,
    endedAt: null,
    version: 1,
    ttlMinutes: 45,
    movementDirection: MovementDirection.NORTH,
    endReason: null,
    createdAt: STARTED_AT,
    ...overrides,
  };
}

function makeEvidence(
  overrides: Partial<ThreatEventEvidence> = {},
): ThreatEventEvidence {
  return {
    id: 'evidence-a',
    threatEventId: 'event-1',
    signalId: 'signal-a',
    sourceId: 'source-1',
    createdAt: EVIDENCE_A_AT,
    ...overrides,
  } as ThreatEventEvidence;
}

function editedClaim(): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'Port Aldin',
      start: 16,
      end: 26,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: 'state-1',
      communityId: 'community-1',
      settlementId: null,
    },
    evidenceText: 'high winds over Port Aldin, updated',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0.55,
    reasoningSummary: 'rule',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

interface EventWriteParams {
  id?: string;
  ended?: ThreatStatus;
  statuses?: ThreatStatus[];
}

function acceptsEventWrite(
  row: ThreatEvent | undefined,
  params: EventWriteParams,
): row is ThreatEvent {
  if (!row) {
    return false;
  }
  if (params.ended != null && row.status === params.ended) {
    return false;
  }
  return !params.statuses || params.statuses.includes(row.status);
}

function applyEventPatch(
  row: ThreatEvent,
  patch: Record<string, unknown>,
): void {
  if (patch.lastEvidenceAt instanceof Date) {
    row.lastEvidenceAt = patch.lastEvidenceAt;
  }
  if (typeof patch.confidence === 'number') {
    row.confidence = patch.confidence;
  }
  if (typeof patch.status === 'string') {
    row.status = patch.status as ThreatStatus;
  }
  if (typeof patch.endReason === 'string') {
    row.endReason = patch.endReason as ThreatEndReason;
  }
  if (typeof patch.endedAt === 'function') {
    row.endedAt = new Date();
  }
  if (typeof patch.updatedAt === 'function') {
    row.updatedAt = new Date();
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'movementDirection')) {
    row.movementDirection =
      (patch.movementDirection as ThreatEvent['movementDirection']) ?? null;
  }
}

function createHarness(options: {
  signals: Signal[];
  events: ThreatEvent[];
  evidence: ThreatEventEvidence[];
  onAfterEventLock?: (source: 'append' | 'retract') => Promise<void>;
  onEventLockWait?: (source: 'append' | 'retract') => void;
  onAfterSignalLock?: (source: 'aggregate' | 'retract') => Promise<void>;
  onSignalLockWait?: (source: 'aggregate' | 'retract') => void;
  onAfterAdvisoryLock?: (key: string) => Promise<void>;
  onAdvisoryLockWait?: (key: string) => void;
}) {
  const signals = [...options.signals];
  const events = [...options.events];
  const evidence = [...options.evidence];
  const lockCalls: Array<{ entity: string; lock?: string; order?: string }> =
    [];
  const lockLog: string[] = [];
  let eventLockHeld = false;
  const eventLockWaiters: Array<() => void> = [];
  const signalLocks = new Map<
    string,
    { held: boolean; waiters: Array<() => void> }
  >();

  async function acquireEventLock(source: 'append' | 'retract'): Promise<void> {
    if (eventLockHeld) {
      lockLog.push(`wait:${source}`);
      await new Promise<void>((resolve) => {
        eventLockWaiters.push(resolve);
        options.onEventLockWait?.(source);
      });
    }
    eventLockHeld = true;
    lockLog.push(`acquired:${source}`);
    await options.onAfterEventLock?.(source);
  }

  function releaseEventLock(): void {
    if (!eventLockHeld) {
      return;
    }
    eventLockHeld = false;
    lockLog.push('released');
    const next = eventLockWaiters.shift();
    next?.();
  }

  async function acquireSignalLock(
    id: string,
    source: 'aggregate' | 'retract',
  ): Promise<void> {
    let lock = signalLocks.get(id);
    if (!lock) {
      lock = { held: false, waiters: [] };
      signalLocks.set(id, lock);
    }
    if (lock.held) {
      lockLog.push(`wait:signal:${source}`);
      await new Promise<void>((resolve) => {
        lock.waiters.push(resolve);
        options.onSignalLockWait?.(source);
      });
    }
    lock.held = true;
    lockLog.push(`acquired:signal:${source}`);
    await options.onAfterSignalLock?.(source);
  }

  function releaseSignalLock(id: string): void {
    const lock = signalLocks.get(id);
    if (!lock?.held) {
      return;
    }
    lock.held = false;
    lockLog.push('released:signal');
    const next = lock.waiters.shift();
    next?.();
  }

  const advisoryLocks = new Map<
    string,
    { held: boolean; waiters: Array<() => void> }
  >();

  async function acquireAdvisoryLock(key: string): Promise<void> {
    let lock = advisoryLocks.get(key);
    if (!lock) {
      lock = { held: false, waiters: [] };
      advisoryLocks.set(key, lock);
    }
    if (lock.held) {
      lockLog.push('wait:advisory');
      await new Promise<void>((resolve) => {
        lock.waiters.push(resolve);
        options.onAdvisoryLockWait?.(key);
      });
    }
    lock.held = true;
    lockLog.push('acquired:advisory');
    await options.onAfterAdvisoryLock?.(key);
  }

  function releaseAdvisoryLock(key: string): void {
    const lock = advisoryLocks.get(key);
    if (!lock?.held) {
      return;
    }
    lock.held = false;
    lockLog.push('released:advisory');
    const next = lock.waiters.shift();
    next?.();
  }

  const signalRepo = {
    find: jest.fn(async (opts?: { where?: Record<string, unknown> }) => {
      const where = opts?.where ?? {};
      const ids = inList(where.id);
      if (where.id != null) {
        return signals.filter((row) => ids.includes(row.id));
      }
      const rawMessageId = where.rawMessageId;
      const fingerprint = where.claimFingerprint;
      return signals.filter((row) => {
        if (
          typeof rawMessageId === 'string' &&
          row.rawMessageId !== rawMessageId
        ) {
          return false;
        }
        if (
          typeof fingerprint === 'string' &&
          row.claimFingerprint !== fingerprint
        ) {
          return false;
        }
        return true;
      });
    }),
    findOne: jest.fn(
      async (opts: {
        where: {
          rawMessageId?: string;
          claimFingerprint?: string;
          id?: string;
        };
        relations?: unknown;
      }) => {
        const where = opts.where;
        return (
          signals.find((row) => {
            if (where.id && row.id !== where.id) {
              return false;
            }
            if (where.rawMessageId && row.rawMessageId !== where.rawMessageId) {
              return false;
            }
            if (
              where.claimFingerprint &&
              row.claimFingerprint !== where.claimFingerprint
            ) {
              return false;
            }
            return true;
          }) ?? null
        );
      },
    ),
    create: jest.fn((value: Partial<Signal>) => ({ ...value })),
    save: jest.fn(async (value: Signal) => {
      if (value.id) {
        const index = signals.findIndex((row) => row.id === value.id);
        if (index >= 0) {
          signals[index] = value;
          return value;
        }
      }
      const saved = {
        ...value,
        id: value.id ?? `signal-${signals.length + 1}`,
      };
      signals.push(saved);
      return saved;
    }),
  };

  const evidenceRepo = {
    create: jest.fn((value: Partial<ThreatEventEvidence>) => ({ ...value })),
    save: jest.fn(async (value: ThreatEventEvidence) => {
      const existing = evidence.find(
        (row) =>
          row.signalId === value.signalId &&
          row.threatEventId === value.threatEventId,
      );
      if (existing) {
        return existing;
      }
      const saved = {
        ...value,
        id: value.id ?? `evidence-${evidence.length + 1}`,
        createdAt: value.createdAt ?? new Date(),
      };
      evidence.push(saved);
      return saved;
    }),
    find: jest.fn(async (opts?: { where?: Record<string, unknown> }) => {
      const where = opts?.where ?? {};
      return evidence.filter((row) => {
        if (
          typeof where.threatEventId === 'string' &&
          row.threatEventId !== where.threatEventId
        ) {
          return false;
        }
        if (where.signalId != null) {
          const ids = inList(where.signalId);
          if (!ids.includes(row.signalId)) {
            return false;
          }
        }
        return true;
      });
    }),
    findOne: jest.fn(async (opts?: { where?: Record<string, unknown> }) => {
      const where = opts?.where ?? {};
      return (
        evidence.find((row) => {
          if (
            typeof where.threatEventId === 'string' &&
            row.threatEventId !== where.threatEventId
          ) {
            return false;
          }
          if (typeof where.signalId === 'string') {
            return row.signalId === where.signalId;
          }
          if (where.signalId != null) {
            return inList(where.signalId).includes(row.signalId);
          }
          return true;
        }) ?? null
      );
    }),
  };

  const matchingOpenEvents = (params: Record<string, unknown>) =>
    events.filter((item) => {
      if (params.type && item.threatType !== params.type) {
        return false;
      }
      if (params.communityId && item.communityId !== params.communityId) {
        return false;
      }
      if (params.stateId && item.stateId !== params.stateId) {
        return false;
      }
      if (Array.isArray(params.statuses)) {
        return (params.statuses as ThreatStatus[]).includes(item.status);
      }
      return item.status === ThreatStatus.ACTIVE;
    });

  function createManager(txn: {
    acquiredEventLock: boolean;
    heldSignalIds: string[];
    heldAdvisoryKeys: string[];
  }) {
    return {
      getRepository(entity: unknown) {
        if (entity === ThreatEvent) {
          return eventsRepo;
        }
        if (entity === Signal) {
          return signalRepo;
        }
        if (entity === ThreatEventEvidence) {
          return evidenceRepo;
        }
        throw new Error('unexpected repository');
      },
      createQueryBuilder(entity?: unknown, alias?: string) {
        if (entity === Signal && alias === 'signal') {
          const filters: Record<string, unknown> = {};
          const qb = {
            setLock(mode: string) {
              lockCalls.push({ entity: 'signal', lock: mode });
              return qb;
            },
            innerJoinAndSelect() {
              return qb;
            },
            where(_sql: string, extra?: Record<string, unknown>) {
              Object.assign(filters, extra ?? {});
              return qb;
            },
            andWhere(_sql: string, extra?: Record<string, unknown>) {
              Object.assign(filters, extra ?? {});
              return qb;
            },
            orderBy(column: string, direction: string) {
              lockCalls.push({
                entity: 'signal',
                order: `${column} ${direction}`,
              });
              return qb;
            },
            async getOne() {
              const id = asIdList(filters.id)[0] ?? '';
              txn.heldSignalIds.push(id);
              await acquireSignalLock(id, 'aggregate');
              return signals.find((row) => row.id === id) ?? null;
            },
            async getMany() {
              const rows = signals
                .filter((row) => {
                  if (
                    filters.rawMessageId &&
                    row.rawMessageId !== filters.rawMessageId
                  ) {
                    return false;
                  }
                  if (filters.kind && row.kind !== filters.kind) {
                    return false;
                  }
                  if (filters.end && row.action === filters.end) {
                    return false;
                  }
                  return row.retractedAt == null;
                })
                .sort((left, right) => left.id.localeCompare(right.id));
              for (const row of rows) {
                txn.heldSignalIds.push(row.id);
                await acquireSignalLock(row.id, 'retract');
              }
              return rows;
            },
          };
          return qb;
        }
        if (entity === ThreatEvent && alias === 'event') {
          const select: {
            id?: string;
            eventIds?: string[];
            setLock: (mode: string) => unknown;
            where: (
              sql: string,
              extra?: { id?: string; eventIds?: string[] },
            ) => unknown;
            orderBy: (column: string, direction: string) => unknown;
            getOne: () => Promise<ThreatEvent | null>;
            getMany: () => Promise<ThreatEvent[]>;
          } = {
            setLock(mode: string) {
              lockCalls.push({ entity: 'event', lock: mode });
              return select;
            },
            where(_sql: string, extra?: { id?: string; eventIds?: string[] }) {
              select.id = extra?.id;
              select.eventIds = extra?.eventIds;
              return select;
            },
            orderBy(column: string, direction: string) {
              lockCalls.push({
                entity: 'event',
                order: `${column} ${direction}`,
              });
              return select;
            },
            async getOne() {
              txn.acquiredEventLock = true;
              await acquireEventLock('append');
              return events.find((item) => item.id === select.id) ?? null;
            },
            async getMany() {
              const ids = [...(select.eventIds ?? [])].sort((left, right) =>
                left.localeCompare(right),
              );
              txn.acquiredEventLock = true;
              await acquireEventLock('retract');
              return events
                .filter((item) => ids.includes(item.id))
                .sort((left, right) => left.id.localeCompare(right.id));
            },
          };
          return select;
        }
        const write = {
          insertRow: null as {
            threatEventId?: string;
            signalId?: string;
            sourceId?: string;
          } | null,
          params: {} as EventWriteParams,
          patch: {} as Record<string, unknown>,
          insert() {
            return write;
          },
          into() {
            return write;
          },
          values(
            value: Record<string, unknown> | Array<Record<string, unknown>>,
          ) {
            const row = Array.isArray(value) ? value[0] : value;
            write.insertRow = {
              threatEventId:
                typeof row?.threatEventId === 'string'
                  ? row.threatEventId
                  : undefined,
              signalId:
                typeof row?.signalId === 'string' ? row.signalId : undefined,
              sourceId:
                typeof row?.sourceId === 'string' ? row.sourceId : undefined,
            };
            return write;
          },
          orIgnore() {
            return write;
          },
          onConflict() {
            return write;
          },
          update() {
            return write;
          },
          set(patch: Record<string, unknown>) {
            write.patch = patch;
            return write;
          },
          where(
            _sql: string,
            extra?: {
              id?: string;
              ended?: ThreatStatus;
              statuses?: ThreatStatus[];
            },
          ) {
            Object.assign(write.params, extra ?? {});
            return write;
          },
          returning() {
            return write;
          },
          async execute() {
            if (write.insertRow) {
              return insertEvidenceRow(write.insertRow);
            }
            return updateEventRow(write.params, write.patch);
          },
        };
        return write;
      },
      async query(sql: string, params?: unknown[]) {
        if (sql.includes('pg_advisory_xact_lock')) {
          const key = typeof params?.[0] === 'string' ? params[0] : '';
          txn.heldAdvisoryKeys.push(key);
          await acquireAdvisoryLock(key);
        }
        return [];
      },
    };
  }

  async function insertEvidenceRow(row: {
    threatEventId?: string;
    signalId?: string;
    sourceId?: string;
  }): Promise<{ raw: ThreatEventEvidence[] }> {
    if (
      typeof row.signalId === 'string' &&
      typeof row.threatEventId === 'string' &&
      evidence.some(
        (item) =>
          item.signalId === row.signalId &&
          item.threatEventId === row.threatEventId,
      )
    ) {
      return { raw: [] };
    }
    const saved = await evidenceRepo.save({
      threatEventId: row.threatEventId ?? '',
      signalId: row.signalId ?? '',
      sourceId: row.sourceId ?? '',
    } as ThreatEventEvidence);
    return { raw: [saved] };
  }

  function updateEventRow(
    params: EventWriteParams,
    patch: Record<string, unknown>,
  ): { raw: ThreatEvent[] } {
    const row = events.find((item) => item.id === params.id);
    if (!acceptsEventWrite(row, params)) {
      return { raw: [] };
    }
    applyEventPatch(row, patch);
    row.version += 1;
    return { raw: [{ ...row }] };
  }

  const eventsRepo = {
    create: jest.fn((value: Partial<ThreatEvent>) => ({ ...value })),
    save: jest.fn(async (value: ThreatEvent) => {
      const saved = {
        ...value,
        id: value.id ?? `created-${events.length + 1}`,
        createdAt: value.createdAt ?? new Date(),
        updatedAt: value.updatedAt ?? new Date(),
      };
      events.push(saved);
      return saved;
    }),
    delete: jest.fn(async (criteria: { id?: string }) => {
      const id = criteria.id;
      if (!id) {
        return { affected: 0 };
      }
      const index = events.findIndex((row) => row.id === id);
      if (index < 0) {
        return { affected: 0 };
      }
      events.splice(index, 1);
      return { affected: 1 };
    }),
    createQueryBuilder: () => {
      const params: Record<string, unknown> = {};
      const qb = {
        where(_sql: string, extra?: Record<string, unknown>) {
          Object.assign(params, extra ?? {});
          return qb;
        },
        andWhere(_sql: string, extra?: Record<string, unknown>) {
          Object.assign(params, extra ?? {});
          return qb;
        },
        orderBy() {
          return qb;
        },
        async getMany() {
          return matchingOpenEvents(params);
        },
        async getOne() {
          return (
            matchingOpenEvents(params).sort(
              (left, right) =>
                right.lastEvidenceAt.getTime() - left.lastEvidenceAt.getTime(),
            )[0] ?? null
          );
        },
      };
      return qb;
    },
    manager: {
      transaction: async <T>(
        run: (manager: ReturnType<typeof createManager>) => Promise<T>,
      ) => {
        const txn = {
          acquiredEventLock: false,
          heldSignalIds: [] as string[],
          heldAdvisoryKeys: [] as string[],
        };
        try {
          return await run(createManager(txn));
        } finally {
          if (txn.acquiredEventLock) {
            releaseEventLock();
          }
          for (const key of [...txn.heldAdvisoryKeys].reverse()) {
            releaseAdvisoryLock(key);
          }
          for (const id of [...txn.heldSignalIds].reverse()) {
            releaseSignalLock(id);
          }
        }
      },
    },
  };

  const retraction = new ThreatRetractionService(
    eventsRepo as never,
    new ConfidenceService(),
  );
  const aggregation = new AggregationService(
    eventsRepo as never,
    {
      findOne: jest.fn(async () => {
        return {
          id: ThreatType.STORM_WIND,
          defaultTtlMinutes: 45,
        } as ThreatTypeConfig;
      }),
    } as never,
    new EvidenceMerger(new ConfidenceService()),
  );
  const signalManager = {
    transaction: <T>(
      work: (trx: { getRepository: () => typeof signalRepo }) => Promise<T>,
    ): Promise<T> => work({ getRepository: () => signalRepo }),
  };
  const persist = new SignalService(
    { ...signalRepo, manager: signalManager } as never,
    { find: jest.fn(async () => []) } as never,
  );

  return {
    retraction,
    aggregation,
    persist,
    signals,
    events,
    evidence,
    lockCalls,
    lockLog,
  };
}

describe('ThreatRetractionService', () => {
  it('keeps an aggregated STORM_WIND event ACTIVE when one of two sources is deleted', async () => {
    const first = makeSignal({
      id: 'signal-a',
      rawMessageId: 'raw-1',
      totalConfidence: 0.5,
      movementDirection: MovementDirection.NORTH,
    });
    const second = makeSignal({
      id: 'signal-b',
      rawMessageId: 'raw-2',
      claimFingerprint: 'fp-b',
      totalConfidence: 0.4,
      movementDirection: MovementDirection.EAST,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const event = makeEvent();
    const { retraction, signals, events, evidence } = createHarness({
      signals: [first, second],
      events: [event],
      evidence: [
        makeEvidence({
          id: 'evidence-a',
          signalId: 'signal-a',
          sourceId: 'source-1',
          createdAt: EVIDENCE_A_AT,
        }),
        makeEvidence({
          id: 'evidence-b',
          signalId: 'signal-b',
          sourceId: 'source-2',
          createdAt: EVIDENCE_B_AT,
        }),
      ],
    });

    const changed = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );

    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({
      id: 'event-1',
      status: ThreatStatus.ACTIVE,
      confidence: new ConfidenceService().calculateEventConfidence([0.4]),
      version: 2,
      startedAt: STARTED_AT,
      ttlMinutes: 45,
      scopeType: ThreatScope.COMMUNITY,
      lastEvidenceAt: EVIDENCE_B_AT,
      endReason: null,
    });
    expect(signals.find((row) => row.id === 'signal-a')).toMatchObject({
      retractedAt: expect.any(Date) as Date,
      retractionReason: SignalRetractionReason.SOURCE_MESSAGE_DELETED,
      reasoningSummary: 'rule match',
    });
    expect(signals.find((row) => row.id === 'signal-b')).toMatchObject({
      retractedAt: null,
    });
    expect(events[0]?.status).toBe(ThreatStatus.ACTIVE);
    expect(events[0]?.version).toBe(2);
    expect(evidence).toHaveLength(2);
    expect(signals.some((row) => row.action === ThreatAction.END)).toBe(false);
  });

  it('ends the event when the last evidence is deleted', async () => {
    const { retraction, events, evidence, signals } = createHarness({
      signals: [makeSignal()],
      events: [makeEvent({ confidence: 0.5 })],
      evidence: [makeEvidence()],
    });
    const changed = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(changed[0]?.status).toBe(ThreatStatus.ENDED);
    expect(changed[0]?.endReason).toBe(ThreatEndReason.SOURCE_MESSAGE_DELETED);
    expect(changed[0]?.endedAt).toBeInstanceOf(Date);
    expect(changed[0]?.version).toBe(2);
    expect(events[0]?.status).toBe(ThreatStatus.ENDED);
    expect(evidence).toHaveLength(1);
    expect(signals.some((row) => row.action === ThreatAction.END)).toBe(false);
  });

  it('ends the event with REPROCESSED when its message is understood again', async () => {
    const { retraction, signals } = createHarness({
      signals: [makeSignal()],
      events: [makeEvent({ confidence: 0.5 })],
      evidence: [makeEvidence()],
    });
    const changed = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.REPROCESSED,
    );
    expect(changed[0]?.status).toBe(ThreatStatus.ENDED);
    expect(changed[0]?.endReason).toBe(ThreatEndReason.REPROCESSED);
    expect(signals[0]?.retractionReason).toBe(
      SignalRetractionReason.REPROCESSED,
    );
  });

  it('ends the event on last-evidence edit so a later START can open a new event', async () => {
    const { retraction, aggregation, persist, events, signals } = createHarness(
      {
        signals: [makeSignal()],
        events: [makeEvent({ confidence: 0.5 })],
        evidence: [makeEvidence()],
      },
    );
    const closed = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );
    expect(closed[0]?.status).toBe(ThreatStatus.ENDED);
    expect(closed[0]?.endReason).toBe(ThreatEndReason.SOURCE_MESSAGE_EDITED);
    expect(closed[0]?.endReason).not.toBe(ThreatEndReason.EXPLICIT_SIGNAL);

    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin, updated',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [editedClaim()];
    const saved = await persist.persistFromState(state);
    expect(saved[0]?.retractedAt).toBeNull();
    expect(saved[0]?.action).toBe(ThreatAction.START);
    expect(signals.filter((row) => row.action === ThreatAction.END)).toEqual(
      [],
    );
    saved[0].rawMessage = { sourceId: 'source-1' } as Signal['rawMessage'];

    const results = await aggregation.aggregate(saved[0]);
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(results[0].event.id).not.toBe('event-1');
    expect(results[0].event.status).toBe(ThreatStatus.ACTIVE);
    expect(events.find((row) => row.id === 'event-1')?.status).toBe(
      ThreatStatus.ENDED,
    );
  });

  it('falls back to the next remaining movementDirection and then to null', async () => {
    const latest = makeSignal({
      id: 'signal-a',
      movementDirection: MovementDirection.NORTH,
      createdAt: EVIDENCE_A_AT,
    });
    const earlier = makeSignal({
      id: 'signal-b',
      rawMessageId: 'raw-2',
      claimFingerprint: 'fp-b',
      totalConfidence: 0.4,
      movementDirection: MovementDirection.EAST,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const middleWithoutDirection = makeSignal({
      id: 'signal-c',
      rawMessageId: 'raw-3',
      claimFingerprint: 'fp-c',
      totalConfidence: 0.3,
      movementDirection: null,
      createdAt: EVIDENCE_C_AT,
      rawMessage: { sourceId: 'source-3' } as Signal['rawMessage'],
    });
    const { retraction, events } = createHarness({
      signals: [latest, earlier, middleWithoutDirection],
      events: [makeEvent()],
      evidence: [
        makeEvidence({
          id: 'evidence-a',
          signalId: 'signal-a',
          sourceId: 'source-1',
          createdAt: EVIDENCE_A_AT,
        }),
        makeEvidence({
          id: 'evidence-b',
          signalId: 'signal-b',
          sourceId: 'source-2',
          createdAt: EVIDENCE_B_AT,
        }),
        makeEvidence({
          id: 'evidence-c',
          signalId: 'signal-c',
          sourceId: 'source-3',
          createdAt: EVIDENCE_C_AT,
        }),
      ],
    });

    const afterLatest = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(afterLatest[0]?.movementDirection).toBe(MovementDirection.EAST);
    expect(events[0]?.movementDirection).toBe(MovementDirection.EAST);

    const afterEarlier = await retraction.retractFromRawMessage(
      'raw-2',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(afterEarlier[0]?.movementDirection).toBeNull();
    expect(events[0]?.movementDirection).toBeNull();
    expect(events[0]?.status).toBe(ThreatStatus.ACTIVE);
  });

  it('is idempotent: a repeated delete does not bump version again', async () => {
    const { retraction, events } = createHarness({
      signals: [
        makeSignal(),
        makeSignal({
          id: 'signal-b',
          rawMessageId: 'raw-2',
          claimFingerprint: 'fp-b',
          totalConfidence: 0.4,
          rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
        }),
      ],
      events: [makeEvent()],
      evidence: [
        makeEvidence(),
        makeEvidence({
          id: 'evidence-b',
          signalId: 'signal-b',
          sourceId: 'source-2',
          createdAt: EVIDENCE_B_AT,
        }),
      ],
    });
    const first = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    const second = await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(first).toHaveLength(1);
    expect(second).toEqual([]);
    expect(events[0]?.version).toBe(2);
  });

  it('locks signals then events by id with FOR UPDATE and drops retracted evidence from confidence', async () => {
    const first = makeSignal({
      id: 'signal-a',
      totalConfidence: 0.5,
      createdAt: EVIDENCE_A_AT,
    });
    const second = makeSignal({
      id: 'signal-b',
      rawMessageId: 'raw-2',
      claimFingerprint: 'fp-b',
      totalConfidence: 0.4,
      movementDirection: null,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const { retraction, lockCalls, events } = createHarness({
      signals: [first, second],
      events: [makeEvent({ lastEvidenceAt: EVIDENCE_A_AT, confidence: 0.7 })],
      evidence: [
        makeEvidence({
          createdAt: EVIDENCE_A_AT,
        }),
        makeEvidence({
          id: 'evidence-b',
          signalId: 'signal-b',
          sourceId: 'source-2',
          createdAt: EVIDENCE_B_AT,
        }),
      ],
    });
    await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(
      lockCalls.filter((item) => item.lock).map((item) => item.entity),
    ).toEqual(['signal', 'event']);
    expect(
      lockCalls.filter((item) => item.lock).map((item) => item.lock),
    ).toEqual(['pessimistic_write', 'pessimistic_write']);
    expect(lockCalls.some((item) => item.order === 'signal.id ASC')).toBe(true);
    expect(lockCalls.some((item) => item.order === 'event.id ASC')).toBe(true);
    expect(events[0]?.lastEvidenceAt).toEqual(EVIDENCE_B_AT);
    expect(events[0]?.confidence).toBe(
      new ConfidenceService().calculateEventConfidence([0.4]),
    );
    expect(events[0]?.confidence).not.toBe(
      new ConfidenceService().calculateEventConfidence([0.5, 0.4]),
    );
  });

  it('serializes concurrent appendEvidence and retract so confidence cannot keep a retracted Signal', async () => {
    let releaseAppend: (() => void) | undefined;
    const holdAppend = new Promise<void>((resolve) => {
      releaseAppend = resolve;
    });
    let resolveAppendLocked: (() => void) | undefined;
    const appendLockedAt = new Promise<void>((resolve) => {
      resolveAppendLocked = resolve;
    });
    let resolveRetractWaiting: (() => void) | undefined;
    const retractWaitingAt = new Promise<void>((resolve) => {
      resolveRetractWaiting = resolve;
    });
    const first = makeSignal({
      id: 'signal-a',
      totalConfidence: 0.5,
    });
    const second = makeSignal({
      id: 'signal-b',
      rawMessageId: 'raw-2',
      claimFingerprint: 'fp-b',
      totalConfidence: 0.4,
      movementDirection: null,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const incoming = makeSignal({
      id: 'signal-c',
      rawMessageId: 'raw-3',
      claimFingerprint: 'fp-c',
      totalConfidence: 0.3,
      action: ThreatAction.START,
      movementDirection: null,
      createdAt: new Date('2026-01-01T00:03:00.000Z'),
      rawMessage: { sourceId: 'source-3' } as Signal['rawMessage'],
    });
    const { retraction, aggregation, events, lockLog, signals } = createHarness(
      {
        signals: [first, second, incoming],
        events: [makeEvent({ lastEvidenceAt: new Date() })],
        evidence: [
          makeEvidence(),
          makeEvidence({
            id: 'evidence-b',
            signalId: 'signal-b',
            sourceId: 'source-2',
            createdAt: EVIDENCE_B_AT,
          }),
        ],
        onAfterEventLock: async (source) => {
          if (source === 'append') {
            resolveAppendLocked?.();
            await holdAppend;
          }
        },
        onEventLockWait: (source) => {
          if (source === 'retract') {
            resolveRetractWaiting?.();
          }
        },
      },
    );

    const appendPromise = aggregation.aggregate(incoming);
    await appendLockedAt;
    const retractPromise = retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    await retractWaitingAt;
    expect(lockLog).toContain('acquired:append');
    expect(lockLog).toContain('wait:retract');
    releaseAppend?.();
    await Promise.all([appendPromise, retractPromise]);
    expect(lockLog.indexOf('acquired:append')).toBeLessThan(
      lockLog.indexOf('acquired:retract'),
    );
    expect(
      signals.find((row) => row.id === 'signal-a')?.retractedAt,
    ).toBeInstanceOf(Date);
    expect(events[0]?.status).toBe(ThreatStatus.ACTIVE);
    expect(events[0]?.confidence).toBe(
      new ConfidenceService().calculateEventConfidence([0.4, 0.3]),
    );
    expect(events[0]?.confidence).not.toBe(
      new ConfidenceService().calculateEventConfidence([0.5, 0.4, 0.3]),
    );
  });

  it('does not create Event or Evidence when a stale aggregate runs after retract', async () => {
    const persisted = makeSignal();
    const staleView = { ...persisted, retractedAt: null };
    const { retraction, aggregation, events, evidence, signals } =
      createHarness({
        signals: [persisted],
        events: [],
        evidence: [],
      });

    await retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(signals[0]?.retractedAt).toBeInstanceOf(Date);

    await expect(aggregation.aggregate(staleView)).resolves.toEqual([]);
    expect(events).toEqual([]);
    expect(evidence).toEqual([]);
  });

  it('lets retract win the Signal lock so a later aggregate cannot attach retracted evidence', async () => {
    let releaseRetract: (() => void) | undefined;
    const holdRetract = new Promise<void>((resolve) => {
      releaseRetract = resolve;
    });
    let resolveRetractLocked: (() => void) | undefined;
    const retractLockedAt = new Promise<void>((resolve) => {
      resolveRetractLocked = resolve;
    });
    let resolveAggregateWaiting: (() => void) | undefined;
    const aggregateWaitingAt = new Promise<void>((resolve) => {
      resolveAggregateWaiting = resolve;
    });
    const target = makeSignal({
      id: 'signal-a',
      totalConfidence: 0.5,
    });
    const other = makeSignal({
      id: 'signal-b',
      rawMessageId: 'raw-2',
      claimFingerprint: 'fp-b',
      totalConfidence: 0.4,
      movementDirection: null,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const staleView = { ...target, retractedAt: null };
    const { retraction, aggregation, events, evidence, signals } =
      createHarness({
        signals: [target, other],
        events: [makeEvent({ lastEvidenceAt: new Date(), confidence: 0.4 })],
        evidence: [
          makeEvidence({
            id: 'evidence-b',
            signalId: 'signal-b',
            sourceId: 'source-2',
            createdAt: EVIDENCE_B_AT,
          }),
        ],
        onAfterSignalLock: async (source) => {
          if (source === 'retract') {
            resolveRetractLocked?.();
            await holdRetract;
          }
        },
        onSignalLockWait: (source) => {
          if (source === 'aggregate') {
            resolveAggregateWaiting?.();
          }
        },
      });

    const retractPromise = retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    await retractLockedAt;
    const aggregatePromise = aggregation.aggregate(staleView);
    await aggregateWaitingAt;
    releaseRetract?.();
    const [retractResult, aggregateResult] = await Promise.all([
      retractPromise,
      aggregatePromise,
    ]);

    expect(aggregateResult).toEqual([]);
    expect(retractResult).toEqual([]);
    expect(
      signals.find((row) => row.id === 'signal-a')?.retractedAt,
    ).toBeInstanceOf(Date);
    expect(events[0]?.status).toBe(ThreatStatus.ACTIVE);
    expect(evidence.map((row) => row.signalId)).toEqual(['signal-b']);
    expect(
      confirmingEvidenceOf(evidence, signals).map((item) => item.signal.id),
    ).toEqual(['signal-b']);
  });

  it('lets aggregate win the Signal lock and still drops that Signal after retract', async () => {
    let releaseAggregate: (() => void) | undefined;
    const holdAggregate = new Promise<void>((resolve) => {
      releaseAggregate = resolve;
    });
    let resolveAggregateLocked: (() => void) | undefined;
    const aggregateLockedAt = new Promise<void>((resolve) => {
      resolveAggregateLocked = resolve;
    });
    let resolveRetractWaiting: (() => void) | undefined;
    const retractWaitingAt = new Promise<void>((resolve) => {
      resolveRetractWaiting = resolve;
    });
    const target = makeSignal({
      id: 'signal-a',
      totalConfidence: 0.5,
    });
    const other = makeSignal({
      id: 'signal-b',
      rawMessageId: 'raw-2',
      claimFingerprint: 'fp-b',
      totalConfidence: 0.4,
      movementDirection: null,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const { retraction, aggregation, events, evidence, signals } =
      createHarness({
        signals: [target, other],
        events: [makeEvent({ lastEvidenceAt: new Date(), confidence: 0.4 })],
        evidence: [
          makeEvidence({
            id: 'evidence-b',
            signalId: 'signal-b',
            sourceId: 'source-2',
            createdAt: EVIDENCE_B_AT,
          }),
        ],
        onAfterSignalLock: async (source) => {
          if (source === 'aggregate') {
            resolveAggregateLocked?.();
            await holdAggregate;
          }
        },
        onSignalLockWait: (source) => {
          if (source === 'retract') {
            resolveRetractWaiting?.();
          }
        },
      });

    const aggregatePromise = aggregation.aggregate(target);
    await aggregateLockedAt;
    const retractPromise = retraction.retractFromRawMessage(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    await retractWaitingAt;
    releaseAggregate?.();
    await Promise.all([aggregatePromise, retractPromise]);

    expect(
      signals.find((row) => row.id === 'signal-a')?.retractedAt,
    ).toBeInstanceOf(Date);
    expect(events[0]?.status).toBe(ThreatStatus.ACTIVE);
    expect(evidence.some((row) => row.signalId === 'signal-a')).toBe(true);
    const remaining = confirmingEvidenceOf(evidence, signals);
    expect(remaining.map((item) => item.signal.id)).toEqual(['signal-b']);
    expect(independentSourceConfidences(remaining)).toEqual([0.4]);
    expect(events[0]?.confidence).toBe(
      new ConfidenceService().calculateEventConfidence([0.4]),
    );
  });

  it.each([
    ['edited', SignalRetractionReason.SOURCE_MESSAGE_EDITED],
    ['deleted', SignalRetractionReason.SOURCE_MESSAGE_DELETED],
  ] as const)(
    'does not reopen ENDED events when an END source message is %s (known limitation)',
    async (_label, reason) => {
      // Retraction currently ignores END signals. An explicit all-clear is not
      // undone if that source message is later edited or deleted, so ENDED
      // events stay ENDED.
      const end = makeSignal({
        id: 'signal-end',
        rawMessageId: 'raw-end',
        action: ThreatAction.END,
        threatType: ThreatType.UNKNOWN,
        claimFingerprint: 'fp-end',
      });
      const wind = makeEvent({
        id: 'wind',
        status: ThreatStatus.ENDED,
        endReason: ThreatEndReason.EXPLICIT_SIGNAL,
        endedAt: EVIDENCE_A_AT,
        version: 2,
      });
      const flood = makeEvent({
        id: 'flood',
        threatType: ThreatType.FLOOD,
        status: ThreatStatus.ENDED,
        endReason: ThreatEndReason.EXPLICIT_SIGNAL,
        endedAt: EVIDENCE_A_AT,
        version: 2,
      });
      const { retraction, events, evidence, signals } = createHarness({
        signals: [end],
        events: [wind, flood],
        evidence: [
          makeEvidence({
            id: 'e-wind-end',
            threatEventId: 'wind',
            signalId: 'signal-end',
            sourceId: 'source-1',
          }),
          makeEvidence({
            id: 'e-flood-end',
            threatEventId: 'flood',
            signalId: 'signal-end',
            sourceId: 'source-1',
          }),
        ],
      });

      await expect(
        retraction.retractFromRawMessage('raw-end', reason),
      ).resolves.toEqual([]);

      expect(events.map((row) => row.status)).toEqual([
        ThreatStatus.ENDED,
        ThreatStatus.ENDED,
      ]);
      expect(events.every((row) => row.version === 2)).toBe(true);
      expect(
        events.every(
          (row) => row.endReason === ThreatEndReason.EXPLICIT_SIGNAL,
        ),
      ).toBe(true);
      expect(signals[0]?.retractedAt).toBeNull();
      expect(evidence).toHaveLength(2);
    },
  );

  it('recalculates a REROUTE target after transferred parent evidence is retracted', async () => {
    const parent = makeSignal({
      id: 'sig-parent',
      rawMessageId: 'raw-parent',
      totalConfidence: 0.5,
    });
    const reroute = makeSignal({
      id: 'sig-reroute',
      rawMessageId: 'raw-child',
      claimFingerprint: 'fp-reroute',
      totalConfidence: 0.4,
      createdAt: EVIDENCE_B_AT,
      rawMessage: { sourceId: 'source-2' } as Signal['rawMessage'],
    });
    const target = makeEvent({
      id: 'evt-target',
      confidence: new ConfidenceService().calculateEventConfidence([0.5, 0.4]),
    });
    const { retraction, events, evidence, signals } = createHarness({
      signals: [parent, reroute],
      events: [target],
      evidence: [
        makeEvidence({
          id: 'e-copied-parent',
          threatEventId: 'evt-target',
          signalId: 'sig-parent',
          sourceId: 'source-1',
          createdAt: EVIDENCE_A_AT,
        }),
        makeEvidence({
          id: 'e-reroute',
          threatEventId: 'evt-target',
          signalId: 'sig-reroute',
          sourceId: 'source-2',
          createdAt: EVIDENCE_B_AT,
        }),
      ],
    });

    const changed = await retraction.retractFromRawMessage(
      'raw-parent',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );

    expect(changed).toHaveLength(1);
    expect(changed[0]?.id).toBe('evt-target');
    expect(changed[0]?.status).toBe(ThreatStatus.ACTIVE);
    expect(changed[0]?.confidence).toBe(
      new ConfidenceService().calculateEventConfidence([0.4]),
    );
    expect(changed[0]?.version).toBe(2);
    expect(changed[0]?.startedAt).toEqual(STARTED_AT);
    expect(changed[0]?.lastEvidenceAt).toEqual(EVIDENCE_B_AT);
    expect(events[0]?.status).toBe(ThreatStatus.ACTIVE);
    expect(
      signals.find((row) => row.id === 'sig-parent')?.retractedAt,
    ).toBeInstanceOf(Date);
    expect(
      signals.find((row) => row.id === 'sig-reroute')?.retractedAt,
    ).toBeNull();
    expect(evidence).toHaveLength(2);
  });
});
