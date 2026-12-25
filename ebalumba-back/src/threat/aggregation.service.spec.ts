import { Logger } from '@nestjs/common';
import {
  ClaimContextRelation,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatEndReason,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { AggregationService } from './aggregation.service';
import { ConfidenceService } from './confidence.service';
import { EvidenceMerger } from './evidence-merger';

import { ThreatTypeTtlConfigError } from './threat-ttl';

function event(overrides: Partial<ThreatEvent>): ThreatEvent {
  return {
    id: 'event-1',
    threatType: ThreatType.STORM_WIND,
    status: ThreatStatus.ACTIVE,
    communityId: 'community-1',
    stateId: 'state-1',
    lastEvidenceAt: new Date(),
    version: 1,
    ttlMinutes: 45,
    movementDirection: null,
    ...overrides,
  } as ThreatEvent;
}

/**
 * A RETURNING row as PostgreSQL sends it: every column is present, so the
 * columns the in-memory events leave out get the values the database holds.
 */
function asDatabaseRow(row: ThreatEvent): ThreatEvent {
  const present = Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  );
  return {
    scopeType: row.communityId
      ? ThreatScope.COMMUNITY
      : row.stateId
        ? ThreatScope.STATE
        : ThreatScope.COUNTRY,
    countryId: null,
    stateId: null,
    communityId: null,
    districtId: null,
    confidence: 0.5,
    startedAt: row.lastEvidenceAt,
    updatedAt: row.lastEvidenceAt,
    endedAt: null,
    endReason: null,
    movementDirection: null,
    createdAt: row.lastEvidenceAt,
    ...present,
  } as ThreatEvent;
}

type SignalOverrides = Omit<Partial<Signal>, 'rawMessage'> & {
  rawMessage?: Pick<RawMessage, 'sourceId'> &
    Partial<Pick<RawMessage, 'publishedAt'>>;
};

function signal(overrides: SignalOverrides): Signal {
  return {
    id: 'signal-1',
    kind: SignalKind.THREAT,
    threatType: ThreatType.STORM_WIND,
    action: ThreatAction.END,
    communityIds: ['community-1'],
    stateIds: ['state-1'],
    totalConfidence: 0.5,
    ...overrides,
  } as Signal;
}

function typeConfig(
  id: ThreatType,
  defaultTtlMinutes: unknown,
): ThreatTypeConfig {
  return { id, defaultTtlMinutes } as ThreatTypeConfig;
}

function inList(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  if (value && typeof value === 'object' && '_value' in value) {
    return inList(value._value);
  }
  return [];
}

type OpenEventFilter = (
  item: ThreatEvent,
  params: Record<string, unknown>,
) => boolean;

const OPEN_EVENT_FILTERS: OpenEventFilter[] = [
  (item, params) => !params.type || item.threatType === params.type,
  (item, params) =>
    !params.communityId || item.communityId === params.communityId,
  (item, params) => !params.stateId || item.stateId === params.stateId,
  (item, params) => !params.countryId || item.countryId === params.countryId,
  (item, params) => !params.scopeType || item.scopeType === params.scopeType,
  (item, params) => !params.districtId || item.districtId === params.districtId,
  (item, params) =>
    !params.notDistrictOnly || Boolean(item.communityId) || !item.districtId,
  (item, params) =>
    !(params.endPublishedAt instanceof Date) ||
    !(item.startedAt instanceof Date) ||
    item.startedAt <= params.endPublishedAt,
  (item, params) =>
    !(params.evidenceAt instanceof Date) ||
    item.lastEvidenceAt.getTime() + item.ttlMinutes * 60_000 >
      params.evidenceAt.getTime(),
  (item, params) =>
    Array.isArray(params.statuses)
      ? (params.statuses as ThreatStatus[]).includes(item.status)
      : item.status === ThreatStatus.ACTIVE,
];

function matchesOpenEventQuery(
  item: ThreatEvent,
  params: Record<string, unknown>,
): boolean {
  return OPEN_EVENT_FILTERS.every((filter) => filter(item, params));
}

type EventPatch = Record<string, unknown>;

function isNullableString(value: unknown): value is string | null {
  return typeof value === 'string' || value === null;
}

function applyLifecyclePatch(row: ThreatEvent, patch: EventPatch): void {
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
  } else if (patch.endedAt instanceof Date) {
    row.endedAt = patch.endedAt;
  }
}

function applyPlacementPatch(row: ThreatEvent, patch: EventPatch): void {
  if (typeof patch.movementDirection === 'string') {
    row.movementDirection =
      patch.movementDirection as ThreatEvent['movementDirection'];
  }
  if (isNullableString(patch.communityId)) {
    row.communityId = patch.communityId;
  }
  if (isNullableString(patch.stateId)) {
    row.stateId = patch.stateId;
  }
  if (isNullableString(patch.countryId)) {
    row.countryId = patch.countryId;
  }
  if (typeof patch.scopeType === 'string') {
    row.scopeType = patch.scopeType as ThreatEvent['scopeType'];
  }
}

interface EventWriteParams {
  id?: string;
  statuses?: ThreatStatus[];
  status?: ThreatStatus;
}

function acceptsEventWrite(
  row: ThreatEvent | undefined,
  params: EventWriteParams,
): row is ThreatEvent {
  if (!row || (params.statuses && !params.statuses.includes(row.status))) {
    return false;
  }
  return !params.status || row.status === params.status;
}

interface EvidenceRow {
  id: string;
  threatEventId: string;
  signalId: string;
  sourceId: string;
  createdAt?: Date;
}

interface EvidenceQuery {
  where?: { threatEventId?: string; signalId?: string };
}

function createService(
  openEvents: ThreatEvent[],
  configs: ThreatTypeConfig[] = [
    typeConfig(ThreatType.STORM_WIND, 45),
    typeConfig(ThreatType.FLOOD, 30),
  ],
  options?: {
    onAfterOpenEventRead?: (row: ThreatEvent) => void;
    persistedSignals?: Signal[];
    onAfterAdvisoryLock?: (key: string) => Promise<void>;
    onAdvisoryLockWait?: (key: string) => void;
  },
): {
  service: AggregationService;
  events: {
    create: jest.Mock;
    save: jest.Mock;
  };
  evidence: {
    save: jest.Mock;
    find: jest.Mock<Promise<EvidenceRow[]>, [EvidenceQuery?]>;
  };
  signals: {
    find: jest.Mock;
    findOne: jest.Mock;
  };
  lockOrder: string[];
} {
  const matchingOpenEvents = (params: Record<string, unknown>) =>
    openEvents.filter((item) => matchesOpenEventQuery(item, params));
  const lockOrder: string[] = [];
  let createdSeq = 0;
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
      lockOrder.push(`wait:advisory`);
      await new Promise<void>((resolve) => {
        lock.waiters.push(resolve);
        options?.onAdvisoryLockWait?.(key);
      });
    }
    lock.held = true;
    lockOrder.push('advisory');
    await options?.onAfterAdvisoryLock?.(key);
  }

  function releaseAdvisoryLock(key: string): void {
    const lock = advisoryLocks.get(key);
    if (!lock?.held) {
      return;
    }
    lock.held = false;
    const next = lock.waiters.shift();
    next?.();
  }

  const signalLocks = new Map<
    string,
    { held: boolean; waiters: Array<() => void> }
  >();

  async function acquireSignalLock(id: string): Promise<void> {
    let lock = signalLocks.get(id);
    if (!lock) {
      lock = { held: false, waiters: [] };
      signalLocks.set(id, lock);
    }
    if (lock.held) {
      await new Promise<void>((resolve) => {
        lock.waiters.push(resolve);
      });
    }
    lock.held = true;
  }

  function releaseSignalLock(id: string): void {
    const lock = signalLocks.get(id);
    if (!lock?.held) {
      return;
    }
    lock.held = false;
    const next = lock.waiters.shift();
    next?.();
  }

  const persistedFor = (id: string): Signal | null => {
    if (options?.persistedSignals) {
      return options.persistedSignals.find((row) => row.id === id) ?? null;
    }
    return signal({
      id,
      action: ThreatAction.START,
      kind: SignalKind.THREAT,
      retractedAt: null,
    });
  };
  const events = {
    find: jest.fn(async (opts?: { where?: { id?: unknown } }) => {
      const ids = inList(opts?.where?.id);
      if (ids.length > 0) {
        return openEvents.filter((item) => ids.includes(item.id));
      }
      return [...openEvents];
    }),
    createQueryBuilder: () => {
      const params: Record<string, unknown> = {};
      const qb = {
        where(_sql: string, extra?: Record<string, unknown>) {
          Object.assign(params, extra ?? {});
          return qb;
        },
        andWhere(sql: string, extra?: Record<string, unknown>) {
          Object.assign(params, extra ?? {});
          if (sql.includes('event.districtId IS NOT NULL')) {
            params.notDistrictOnly = true;
          }
          return qb;
        },
        orderBy() {
          return qb;
        },
        async getMany() {
          const matches = matchingOpenEvents(params);
          const snapshots = matches.map((item) => ({ ...item }));
          for (const item of matches) {
            options?.onAfterOpenEventRead?.(item);
          }
          return snapshots;
        },
        async getOne() {
          const found = matchingOpenEvents(params)[0] ?? null;
          if (!found) {
            return null;
          }
          const snapshot = { ...found };
          options?.onAfterOpenEventRead?.(found);
          return snapshot;
        },
      };
      return qb;
    },
    create: jest.fn((value: Partial<ThreatEvent>) => ({ ...value })),
    save: jest.fn(async (value: ThreatEvent) => {
      if (!value.id) {
        createdSeq += 1;
        value.id = `created-${value.threatType}-${createdSeq}`;
      }
      if (!openEvents.some((row) => row.id === value.id)) {
        openEvents.push(value);
      }
      return value;
    }),
    delete: jest.fn(async (criteria: { id?: string }) => {
      const id = criteria.id;
      if (!id) {
        return { affected: 0 };
      }
      const index = openEvents.findIndex((row) => row.id === id);
      if (index < 0) {
        return { affected: 0 };
      }
      openEvents.splice(index, 1);
      return { affected: 1 };
    }),
    manager: {
      getRepository: (entity: unknown) => txManager.getRepository(entity),
      transaction: async <T>(
        run: (manager: {
          createQueryBuilder: (...args: unknown[]) => unknown;
          getRepository: (entity: unknown) => unknown;
          query: (sql: string, params?: unknown[]) => Promise<unknown>;
        }) => Promise<T>,
      ) => {
        const heldKeys: string[] = [];
        const heldSignals: string[] = [];
        try {
          return await run({
            getRepository: (entity: unknown) => txManager.getRepository(entity),
            createQueryBuilder: (entity?: unknown) => {
              const qb = txManager.createQueryBuilder(entity);
              if (entity === Signal) {
                const select = qb as {
                  id: string;
                  getOne: () => Promise<Signal | null>;
                };
                const originalGetOne = select.getOne.bind(select);
                select.getOne = async () => {
                  heldSignals.push(select.id);
                  await acquireSignalLock(select.id);
                  return originalGetOne();
                };
              }
              return qb;
            },
            query: async (sql: string, params?: unknown[]) => {
              if (sql.includes('pg_advisory_xact_lock')) {
                const key = typeof params?.[0] === 'string' ? params[0] : '';
                heldKeys.push(key);
                await acquireAdvisoryLock(key);
              }
              return [];
            },
          });
        } finally {
          for (const key of [...heldKeys].reverse()) {
            releaseAdvisoryLock(key);
          }
          for (const id of [...heldSignals].reverse()) {
            releaseSignalLock(id);
          }
        }
      },
    },
  };
  const evidenceRows: EvidenceRow[] = [];
  const evidence = {
    create: (value: unknown) => value,
    save: jest.fn(
      async (value: {
        id?: string;
        threatEventId: string;
        signalId: string;
        sourceId: string;
      }) => {
        const existing = evidenceRows.find(
          (row) =>
            row.signalId === value.signalId &&
            row.threatEventId === value.threatEventId,
        );
        if (existing) {
          return existing;
        }
        const saved = {
          ...value,
          id: value.id ?? `evidence-${evidenceRows.length + 1}`,
        };
        evidenceRows.push(saved);
        return saved;
      },
    ),
    find: jest.fn<Promise<EvidenceRow[]>, [EvidenceQuery?]>(
      async (opts?: EvidenceQuery) => {
        const eventId = opts?.where?.threatEventId;
        const signalId = opts?.where?.signalId;
        return evidenceRows.filter((row) => {
          if (typeof eventId === 'string' && row.threatEventId !== eventId) {
            return false;
          }
          if (typeof signalId === 'string' && row.signalId !== signalId) {
            return false;
          }
          return true;
        });
      },
    ),
    findOne: jest.fn(
      async (opts?: {
        where?: { threatEventId?: string; signalId?: string };
      }) => {
        const eventId = opts?.where?.threatEventId;
        const signalId = opts?.where?.signalId;
        return (
          evidenceRows.find((row) => {
            if (typeof eventId === 'string' && row.threatEventId !== eventId) {
              return false;
            }
            if (typeof signalId === 'string' && row.signalId !== signalId) {
              return false;
            }
            return true;
          }) ?? null
        );
      },
    ),
  };
  const signals = {
    findOne: jest.fn(async (opts?: { where?: { id?: string } }) => {
      const id = opts?.where?.id;
      return typeof id === 'string' ? persistedFor(id) : null;
    }),
    find: jest.fn(
      async (opts?: { where?: { id?: unknown; rawMessageId?: string } }) => {
        const ids = inList(opts?.where?.id);
        if (ids.length > 0) {
          return ids
            .map((id) => persistedFor(id))
            .filter((row): row is Signal => row != null);
        }
        const rawMessageId = opts?.where?.rawMessageId;
        if (typeof rawMessageId === 'string') {
          return (options?.persistedSignals ?? []).filter(
            (row) => row.rawMessageId === rawMessageId,
          );
        }
        return [];
      },
    ),
  };
  const typeConfigs = {
    findOne: jest.fn(
      async ({ where: { id } }: { where: { id: ThreatType } }) =>
        configs.find((config) => config.id === id) ?? null,
    ),
  };
  async function insertEvidenceRow(row: {
    threatEventId?: string;
    signalId?: string;
    sourceId?: string;
  }): Promise<{ raw: EvidenceRow[] }> {
    if (
      typeof row.signalId === 'string' &&
      typeof row.threatEventId === 'string' &&
      evidenceRows.some(
        (item) =>
          item.signalId === row.signalId &&
          item.threatEventId === row.threatEventId,
      )
    ) {
      return { raw: [] };
    }
    const saved = await evidence.save({
      threatEventId: row.threatEventId ?? '',
      signalId: row.signalId ?? '',
      sourceId: row.sourceId ?? '',
    });
    return { raw: [saved] };
  }

  function updateEventRow(
    params: EventWriteParams,
    patch: EventPatch,
  ): { raw: ThreatEvent[] } {
    const row = openEvents.find((item) => item.id === params.id);
    if (!acceptsEventWrite(row, params)) {
      return { raw: [] };
    }
    applyLifecyclePatch(row, patch);
    row.version += 1;
    applyPlacementPatch(row, patch);
    return { raw: [asDatabaseRow(row)] };
  }

  const txManager = {
    getRepository(entity: unknown) {
      if (entity === ThreatEvent) {
        return events;
      }
      if (entity === ThreatEventEvidence) {
        return evidence;
      }
      if (entity === Signal) {
        return signals;
      }
      throw new Error('unexpected repository');
    },
    createQueryBuilder(entity?: unknown) {
      if (entity === Signal) {
        const select = {
          id: '',
          setLock(mode: string) {
            lockOrder.push(`signal:${mode}`);
            return select;
          },
          innerJoinAndSelect() {
            return select;
          },
          leftJoinAndSelect() {
            return select;
          },
          where(_sql: string, extra?: { id?: string }) {
            select.id = extra?.id ?? '';
            return select;
          },
          andWhere() {
            return select;
          },
          orderBy() {
            return select;
          },
          async getOne() {
            if (!select.id) {
              throw new Error('signal lock query is missing id');
            }
            return persistedFor(select.id);
          },
          async getMany() {
            return [];
          },
        };
        return select;
      }
      if (entity === ThreatEvent) {
        const select = {
          id: '',
          setLock(mode: string) {
            lockOrder.push(`event:${mode}`);
            return select;
          },
          where(_sql: string, extra?: { id?: string }) {
            select.id = extra?.id ?? '';
            return select;
          },
          async getOne() {
            if (!select.id) {
              throw new Error('lock query is missing id');
            }
            return openEvents.find((item) => item.id === select.id) ?? null;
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
            statuses?: ThreatStatus[];
            status?: ThreatStatus;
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
  };
  return {
    events,
    evidence,
    signals,
    lockOrder,
    service: new AggregationService(
      events as never,
      typeConfigs as never,
      new EvidenceMerger(new ConfidenceService()),
    ),
  };
}

describe('AggregationService', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('does not create a ThreatEvent from SignalKind.INFO', async () => {
    const { service } = createService([]);
    await expect(
      service.aggregate(
        signal({
          kind: SignalKind.INFO,
          threatType: null,
          action: ThreatAction.UNKNOWN,
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('does not create a ThreatEvent from typed INFO', async () => {
    const { service, events } = createService([]);
    await expect(
      service.aggregate(
        signal({
          kind: SignalKind.INFO,
          threatType: ThreatType.FLOOD_COASTAL,
          countryIds: ['country-arcadia'],
          communityIds: [],
          stateIds: [],
        }),
      ),
    ).resolves.toEqual([]);
    expect(events.create).not.toHaveBeenCalled();
  });

  it('does not create a ThreatEvent when threatType is missing', async () => {
    const { service } = createService([]);
    await expect(
      service.aggregate(
        signal({
          threatType: null,
          action: ThreatAction.START,
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('does not create a ThreatEvent when location is unresolved', async () => {
    const { service } = createService([]);
    await expect(
      service.aggregate(
        signal({
          threatType: ThreatType.WILDFIRE,
          action: ThreatAction.START,
          communityIds: [],
          stateIds: [],
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('does not silently use communityIds[0] when several communities are mixed', async () => {
    const { service } = createService([event({ communityId: 'community-1' })]);
    await expect(
      service.aggregate(
        signal({
          action: ThreatAction.START,
          communityIds: ['community-1', 'community-2'],
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('does not close a FLOOD event with a typed STORM_WIND END', async () => {
    const flood = event({
      id: 'flood',
      threatType: ThreatType.FLOOD,
    });
    const { service } = createService([flood]);
    const results = await service.aggregate(
      signal({ threatType: ThreatType.STORM_WIND }),
    );
    expect(results).toEqual([]);
    expect(flood.status).toBe(ThreatStatus.ACTIVE);
  });

  it('closes a STORM_WIND event with a typed STORM_WIND END', async () => {
    const wind = event({ id: 'wind', threatType: ThreatType.STORM_WIND });
    const { service } = createService([wind]);
    const results = await service.aggregate(
      signal({ threatType: ThreatType.STORM_WIND }),
    );
    expect(results).toHaveLength(1);
    expect(results[0].event.status).toBe(ThreatStatus.ENDED);
    expect(results[0].event.id).toBe('wind');
    expect(results[0].event.endReason).toBe(ThreatEndReason.EXPLICIT_SIGNAL);
  });

  it('closes STORM_WIND and FLOOD events with one UNKNOWN END and does not duplicate evidence on retry', async () => {
    const end = signal({
      id: 'signal-end',
      threatType: ThreatType.UNKNOWN,
      action: ThreatAction.END,
      rawMessage: { sourceId: 'source-end' },
    });
    const { service, evidence } = createService([
      event({ id: 'wind', threatType: ThreatType.STORM_WIND }),
      event({ id: 'flood', threatType: ThreatType.FLOOD }),
    ]);
    const results = await service.aggregate(end);
    expect(results.map((item) => item.event.id).sort()).toEqual([
      'flood',
      'wind',
    ]);
    expect(
      results.every((item) => item.event.status === ThreatStatus.ENDED),
    ).toBe(true);
    expect(
      results.every(
        (item) => item.event.endReason === ThreatEndReason.EXPLICIT_SIGNAL,
      ),
    ).toBe(true);
    expect(evidence.save).toHaveBeenCalledTimes(2);
    const attached = evidence.save.mock.calls.map(
      ([row]: [{ threatEventId: string; signalId: string }]) => row,
    );
    expect(attached.map((row) => row.threatEventId).sort()).toEqual([
      'flood',
      'wind',
    ]);
    expect(attached.every((row) => row.signalId === 'signal-end')).toBe(true);

    await expect(service.aggregate(end)).resolves.toEqual([]);
    expect(evidence.save).toHaveBeenCalledTimes(2);
  });

  it('does not close events of another region', async () => {
    const other = event({
      id: 'other',
      communityId: 'community-2',
      threatType: ThreatType.STORM_WIND,
    });
    const { service } = createService([other]);
    const results = await service.aggregate(
      signal({ threatType: ThreatType.UNKNOWN }),
    );
    expect(results).toEqual([]);
    expect(other.status).toBe(ThreatStatus.ACTIVE);
  });

  it('closes an active event whose last evidence is hours old', async () => {
    const old = event({
      id: 'old',
      lastEvidenceAt: new Date(Date.now() - 3 * 60 * 60_000),
    });
    const { service } = createService([old]);
    const results = await service.aggregate(signal({}));
    expect(results).toHaveLength(1);
    expect(results[0].event.status).toBe(ThreatStatus.ENDED);
  });

  it('closes a STALE event with an END signal', async () => {
    const stale = event({ id: 'stale', status: ThreatStatus.STALE });
    const { service } = createService([stale]);
    const results = await service.aggregate(signal({}));
    expect(results).toHaveLength(1);
    expect(results[0].event.id).toBe('stale');
    expect(stale.status).toBe(ThreatStatus.ENDED);
    expect(stale.endReason).toBe(ThreatEndReason.EXPLICIT_SIGNAL);
  });

  it('leaves an event alone when the END was published before its first evidence', async () => {
    const startedAt = new Date(Date.now() - 5 * 60_000);
    const current = event({ id: 'current', startedAt });
    const { service } = createService([current]);
    const lateEnd = signal({
      rawMessage: {
        sourceId: 'source-1',
        publishedAt: new Date(startedAt.getTime() - 60_000),
      },
    });
    await expect(service.aggregate(lateEnd)).resolves.toEqual([]);
    expect(current.status).toBe(ThreatStatus.ACTIVE);

    const laterEnd = signal({
      rawMessage: {
        sourceId: 'source-1',
        publishedAt: new Date(startedAt.getTime() + 60_000),
      },
    });
    const results = await service.aggregate(laterEnd);
    expect(results.map((result) => result.event.id)).toEqual(['current']);
    expect(current.status).toBe(ThreatStatus.ENDED);
  });

  it('joins an ACTIVE event whose last evidence is older than half an hour', async () => {
    const active = event({
      id: 'active',
      ttlMinutes: 60,
      lastEvidenceAt: new Date(Date.now() - 50 * 60_000),
    });
    const { service, events } = createService([active]);
    const results = await service.aggregate(
      signal({ id: 'signal-late', action: ThreatAction.UPDATE }),
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      created: false,
      event: { id: 'active' },
    });
    expect(events.create).not.toHaveBeenCalled();
  });

  it('opens a new event instead of joining a STALE one', async () => {
    const stale = event({ id: 'stale', status: ThreatStatus.STALE });
    const { service } = createService([stale]);
    const results = await service.aggregate(
      signal({ id: 'signal-new', action: ThreatAction.START }),
    );
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(stale.status).toBe(ThreatStatus.STALE);
  });

  it('returns an empty array when no matching open events exist', async () => {
    const { service } = createService([]);
    await expect(service.aggregate(signal({}))).resolves.toEqual([]);
  });

  it('copies STORM_WIND TTL from ThreatTypeConfig', async () => {
    const { service, events } = createService([]);
    const results = await service.aggregate(
      signal({ action: ThreatAction.START }),
    );
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(results[0].event.ttlMinutes).toBe(45);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        ttlMinutes: 45,
      }),
    );
  });

  it('creates one COUNTRY ThreatEvent without copying it per state', async () => {
    const incoming = signal({
      action: ThreatAction.START,
      threatType: ThreatType.FLOOD,
      countryIds: ['country-arcadia'],
      communityIds: [],
      stateIds: [],
    });
    const { service, events } = createService([], undefined, {
      persistedSignals: [incoming],
    });
    const results = await service.aggregate(incoming);
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(events.create).toHaveBeenCalledTimes(1);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        threatType: ThreatType.FLOOD,
        scopeType: ThreatScope.COUNTRY,
        countryId: 'country-arcadia',
        stateId: null,
        communityId: null,
      }),
    );
  });

  describe('district events', () => {
    function stateSignal(id: string, districtIds: string[]): Signal {
      return signal({
        id,
        action: ThreatAction.START,
        communityIds: [],
        stateIds: ['state-1'],
        districtIds,
      });
    }

    it('keeps two districts of one state as two STATE events with their district_id', async () => {
      const first = stateSignal('signal-northgate', ['district-northgate']);
      const second = stateSignal('signal-frostvale', ['district-frostvale']);
      const { service, events } = createService([], undefined, {
        persistedSignals: [first, second],
      });

      const created = [
        ...(await service.aggregate(first)),
        ...(await service.aggregate(second)),
      ];

      expect(created.map((item) => item.created)).toEqual([true, true]);
      expect(events.create).toHaveBeenCalledTimes(2);
      expect(events.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          scopeType: ThreatScope.STATE,
          stateId: 'state-1',
          communityId: null,
          districtId: 'district-northgate',
        }),
      );
      expect(events.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ districtId: 'district-frostvale' }),
      );
    });

    it('joins a second signal of the same district to its event', async () => {
      const districtEvent = event({
        id: 'district-event',
        scopeType: ThreatScope.STATE,
        communityId: null,
        districtId: 'district-northgate',
      });
      const incoming = stateSignal('signal-2', ['district-northgate']);
      const { service, events } = createService([districtEvent], undefined, {
        persistedSignals: [incoming],
      });

      const results = await service.aggregate(incoming);

      expect(results.map((item) => [item.event.id, item.created])).toEqual([
        ['district-event', false],
      ]);
      expect(events.create).not.toHaveBeenCalled();
    });

    it('does not move a plain state signal into a district event', async () => {
      const districtEvent = event({
        id: 'district-event',
        scopeType: ThreatScope.STATE,
        communityId: null,
        districtId: 'district-northgate',
      });
      const incoming = stateSignal('signal-state', []);
      const { service, events } = createService([districtEvent], undefined, {
        persistedSignals: [incoming],
      });

      const results = await service.aggregate(incoming);

      expect(results).toHaveLength(1);
      expect(results[0].created).toBe(true);
      expect(events.create).toHaveBeenCalledWith(
        expect.objectContaining({ districtId: null, communityId: null }),
      );
    });

    it('gives a community event the district of its community', async () => {
      const incoming = signal({
        id: 'signal-community',
        action: ThreatAction.START,
        districtIds: ['district-northgate'],
      });
      const { service, events } = createService([], undefined, {
        persistedSignals: [incoming],
      });

      await service.aggregate(incoming);

      expect(events.create).toHaveBeenCalledWith(
        expect.objectContaining({
          scopeType: ThreatScope.COMMUNITY,
          communityId: 'community-1',
          districtId: 'district-northgate',
        }),
      );
    });

    it('ends district events with a state-wide END', async () => {
      const districtEvent = event({
        id: 'district-event',
        scopeType: ThreatScope.STATE,
        communityId: null,
        districtId: 'district-northgate',
      });
      const { service } = createService([districtEvent]);

      const results = await service.aggregate(
        signal({ communityIds: [], stateIds: ['state-1'] }),
      );

      expect(results.map((item) => item.event.status)).toEqual([
        ThreatStatus.ENDED,
      ]);
    });
  });

  it('stamps startedAt and lastEvidenceAt from rawMessage.publishedAt', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:10:00.000Z'));
    const publishedAt = new Date('2026-01-01T00:00:00.000Z');
    const incoming = signal({
      action: ThreatAction.START,
      rawMessage: { publishedAt } as Signal['rawMessage'],
    });
    const { service, events } = createService([], undefined, {
      persistedSignals: [incoming],
    });
    const results = await service.aggregate(incoming);
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(results[0].event.startedAt).toEqual(publishedAt);
    expect(results[0].event.lastEvidenceAt).toEqual(publishedAt);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        startedAt: publishedAt,
        lastEvidenceAt: publishedAt,
      }),
    );
  });

  it('skips confirming aggregation when publishedAt plus TTL has expired', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T01:00:00.000Z'));
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const incoming = signal({
      action: ThreatAction.START,
      rawMessage: {
        publishedAt: new Date('2026-01-01T00:00:00.000Z'),
      } as Signal['rawMessage'],
    });
    const { service, events } = createService([], undefined, {
      persistedSignals: [incoming],
    });
    await expect(service.aggregate(incoming)).resolves.toEqual([]);
    expect(events.save).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining(
        '"event":"aggregation_skipped_expired_published_at"',
      ),
    );
    log.mockRestore();
  });

  it('does not refresh lastEvidenceAt to wall-clock time from an older publishedAt', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const existing = event({
      ttlMinutes: 45,
      lastEvidenceAt: new Date('2026-01-01T00:00:00.000Z'),
      version: 1,
    });
    const incoming = signal({
      action: ThreatAction.START,
      rawMessage: {
        publishedAt: new Date('2026-01-01T00:00:00.000Z'),
      } as Signal['rawMessage'],
    });
    const { service } = createService([existing], undefined, {
      persistedSignals: [incoming],
    });
    jest.setSystemTime(new Date('2026-01-01T00:00:40.000Z'));
    const results = await service.aggregate(incoming);
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(false);
    expect(results[0].event.lastEvidenceAt).toEqual(
      new Date('2026-01-01T00:00:00.000Z'),
    );
    expect(results[0].event.ttlMinutes).toBe(45);
  });

  it('copies FLOOD TTL from ThreatTypeConfig', async () => {
    const incoming = signal({
      action: ThreatAction.START,
      threatType: ThreatType.FLOOD,
    });
    const { service } = createService([], undefined, {
      persistedSignals: [incoming],
    });
    const results = await service.aggregate(incoming);
    expect(results[0].event.ttlMinutes).toBe(30);
  });

  it('fails event creation when ThreatTypeConfig is missing', async () => {
    const { service, events } = createService([], []);
    await expect(
      service.aggregate(signal({ action: ThreatAction.START })),
    ).rejects.toBeInstanceOf(ThreatTypeTtlConfigError);
    expect(events.save).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"threatType":"STORM_WIND"'),
    );
  });

  it.each([0, -1, 1.5])(
    'fails event creation when TTL is %p',
    async (defaultTtlMinutes) => {
      const { service, events } = createService(
        [],
        [typeConfig(ThreatType.STORM_WIND, defaultTtlMinutes)],
      );
      await expect(
        service.aggregate(signal({ action: ThreatAction.START })),
      ).rejects.toBeInstanceOf(ThreatTypeTtlConfigError);
      expect(events.save).not.toHaveBeenCalled();
    },
  );

  it('refreshes lastEvidenceAt on new evidence without changing ttlMinutes', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const existing = event({
      ttlMinutes: 45,
      lastEvidenceAt: new Date('2026-01-01T00:00:00.000Z'),
      version: 1,
    });
    const { service } = createService([existing]);
    jest.setSystemTime(new Date('2026-01-01T00:00:40.000Z'));
    const results = await service.aggregate(
      signal({ action: ThreatAction.START }),
    );
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(false);
    expect(results[0].event.id).toBe('event-1');
    expect(results[0].event.lastEvidenceAt).toEqual(
      new Date('2026-01-01T00:00:40.000Z'),
    );
    expect(results[0].event.version).toBe(2);
    expect(results[0].event.ttlMinutes).toBe(45);
    expect(existing.ttlMinutes).toBe(45);
  });

  it('creates a new ACTIVE event when the previous one is already STALE', async () => {
    const stale = event({
      id: 'stale',
      status: ThreatStatus.STALE,
      ttlMinutes: 45,
    });
    const { service, events } = createService([stale]);
    const results = await service.aggregate(
      signal({ action: ThreatAction.START }),
    );
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(results[0].event.status).toBe(ThreatStatus.ACTIVE);
    expect(stale.status).toBe(ThreatStatus.STALE);
    expect(events.create).toHaveBeenCalled();
  });

  it('does not reactivate a row that expiration turned STALE after the ACTIVE read', async () => {
    const existing = event({
      id: 'event-1',
      version: 1,
      ttlMinutes: 45,
      lastEvidenceAt: new Date(),
    });
    const { service, events } = createService(
      [existing],
      [typeConfig(ThreatType.STORM_WIND, 45)],
      {
        onAfterOpenEventRead: (row) => {
          row.status = ThreatStatus.STALE;
          row.version = 2;
        },
      },
    );
    const results = await service.aggregate(
      signal({ action: ThreatAction.START }),
    );
    expect(existing.status).toBe(ThreatStatus.STALE);
    expect(existing.version).toBe(2);
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(true);
    expect(results[0].event.status).toBe(ThreatStatus.ACTIVE);
    expect(results[0].event.id).not.toBe('event-1');
    expect(results[0].event.version).toBe(1);
    expect(events.save).not.toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'event-1',
        status: ThreatStatus.ACTIVE,
      }),
    );
  });

  it('closes ACTIVE to ENDED with a monotonic SQL version when END wins the lock', async () => {
    const existing = event({ version: 1 });
    const { service, events, evidence } = createService([existing]);
    const results = await service.aggregate(signal({}));
    expect(results).toHaveLength(1);
    expect(results[0].event.id).toBe('event-1');
    expect(results[0].event.status).toBe(ThreatStatus.ENDED);
    expect(results[0].event.version).toBe(2);
    expect(existing.status).toBe(ThreatStatus.ENDED);
    expect(existing.version).toBe(2);
    expect(existing.endedAt).toBeInstanceOf(Date);
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).toHaveBeenCalledWith(
      expect.objectContaining({ threatEventId: 'event-1' }),
    );
  });

  it('closes STALE to ENDED with version 3 when expiration won the lock first', async () => {
    const existing = event({ version: 1 });
    const { service, events, evidence } = createService(
      [existing],
      [typeConfig(ThreatType.STORM_WIND, 45)],
      {
        onAfterOpenEventRead: (row) => {
          row.status = ThreatStatus.STALE;
          row.version = 2;
        },
      },
    );
    const results = await service.aggregate(signal({}));
    expect(results).toHaveLength(1);
    expect(results[0].event.id).toBe('event-1');
    expect(results[0].event.status).toBe(ThreatStatus.ENDED);
    expect(results[0].event.version).toBe(3);
    expect(existing.status).toBe(ThreatStatus.ENDED);
    expect(existing.version).toBe(3);
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).toHaveBeenCalledWith(
      expect.objectContaining({ threatEventId: 'event-1' }),
    );
  });

  it('does not republish or mutate an event that is already ENDED', async () => {
    const existing = event({ version: 1 });
    const { service, evidence } = createService(
      [existing],
      [typeConfig(ThreatType.STORM_WIND, 45)],
      {
        onAfterOpenEventRead: (row) => {
          row.status = ThreatStatus.ENDED;
          row.version = 2;
          row.endedAt = new Date();
        },
      },
    );
    const results = await service.aggregate(signal({}));
    expect(results).toEqual([]);
    expect(existing.status).toBe(ThreatStatus.ENDED);
    expect(existing.version).toBe(2);
    expect(evidence.save).not.toHaveBeenCalled();
  });

  it('does not close an ENDED event of the same identity', async () => {
    const ended = event({
      id: 'historical-ended',
      status: ThreatStatus.ENDED,
      version: 4,
    });
    const { service, evidence } = createService([ended]);
    const results = await service.aggregate(signal({}));
    expect(results).toEqual([]);
    expect(ended.version).toBe(4);
    expect(evidence.save).not.toHaveBeenCalled();
  });

  it('updates movementDirection when new evidence has a direction', async () => {
    const existing = event({
      movementDirection: MovementDirection.NORTH,
      version: 1,
    });
    const incoming = signal({
      action: ThreatAction.START,
      movementDirection: MovementDirection.WEST,
    });
    const { service } = createService([existing], undefined, {
      persistedSignals: [incoming],
    });
    const results = await service.aggregate(incoming);
    expect(results).toHaveLength(1);
    expect(results[0].created).toBe(false);
    expect(results[0].event.movementDirection).toBe(MovementDirection.WEST);
    expect(results[0].event.version).toBe(2);
    expect(existing.movementDirection).toBe(MovementDirection.WEST);
  });

  it('keeps the last known movementDirection when new evidence has none', async () => {
    const existing = event({
      movementDirection: MovementDirection.SOUTH,
      version: 1,
    });
    const { service } = createService([existing]);
    const results = await service.aggregate(
      signal({
        action: ThreatAction.START,
        movementDirection: null,
      }),
    );
    expect(results[0].event.movementDirection).toBe(MovementDirection.SOUTH);
    expect(results[0].event.version).toBe(2);
    expect(existing.movementDirection).toBe(MovementDirection.SOUTH);
  });

  it('does not change movementDirection when END closes the event', async () => {
    const existing = event({
      movementDirection: MovementDirection.WEST,
      version: 1,
    });
    const { service } = createService([existing]);
    const results = await service.aggregate(signal({}));
    expect(results[0].event.status).toBe(ThreatStatus.ENDED);
    expect(results[0].event.movementDirection).toBe(MovementDirection.WEST);
  });

  it('copies movementDirection onto a newly created event', async () => {
    const incoming = signal({
      action: ThreatAction.START,
      movementDirection: MovementDirection.EAST,
    });
    const { service, events } = createService([], undefined, {
      persistedSignals: [incoming],
    });
    const results = await service.aggregate(incoming);
    expect(results[0].created).toBe(true);
    expect(results[0].event.movementDirection).toBe(MovementDirection.EAST);
    expect(events.create).toHaveBeenCalledWith(
      expect.objectContaining({
        movementDirection: MovementDirection.EAST,
      }),
    );
  });

  it('closes an aggregated event with EXPLICIT_SIGNAL even when multiple evidence rows exist', async () => {
    const wind = event({ id: 'wind', threatType: ThreatType.STORM_WIND });
    const { service, evidence } = createService([wind]);
    evidence.find.mockResolvedValue([
      {
        id: 'e1',
        threatEventId: 'wind',
        signalId: 's1',
        sourceId: 'src-1',
        createdAt: new Date(),
      },
      {
        id: 'e2',
        threatEventId: 'wind',
        signalId: 's2',
        sourceId: 'src-2',
        createdAt: new Date(),
      },
    ]);
    const results = await service.aggregate(
      signal({ threatType: ThreatType.STORM_WIND }),
    );
    expect(results).toHaveLength(1);
    expect(results[0].event.status).toBe(ThreatStatus.ENDED);
    expect(results[0].event.endReason).toBe(ThreatEndReason.EXPLICIT_SIGNAL);
  });

  it('ignores retracted and END evidence when recalculating confidence', async () => {
    const existing = event({
      version: 1,
      confidence: 0.99,
    });
    const { service, evidence, signals } = createService([existing]);
    const eventEvidence = [
      {
        id: 'e-retracted',
        threatEventId: 'event-1',
        signalId: 's-old',
        sourceId: 'src-1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      {
        id: 'e-end',
        threatEventId: 'event-1',
        signalId: 's-end',
        sourceId: 'src-3',
        createdAt: new Date('2026-01-01T00:00:10.000Z'),
      },
      {
        id: 'e-keep',
        threatEventId: 'event-1',
        signalId: 's-keep',
        sourceId: 'src-2',
        createdAt: new Date('2026-01-01T00:00:20.000Z'),
      },
      {
        id: 'e-new',
        threatEventId: 'event-1',
        signalId: 'signal-1',
        sourceId: 'src-4',
        createdAt: new Date('2026-01-01T00:00:30.000Z'),
      },
    ];
    // Lookups by Event see every row (recalculation after attach); the lookup
    // by Signal runs before attach, when signal-1 has no evidence yet.
    evidence.find.mockImplementation(
      async (opts?: { where?: { signalId?: string } }) =>
        typeof opts?.where?.signalId === 'string' ? [] : eventEvidence,
    );
    signals.find.mockResolvedValue([
      {
        id: 's-old',
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        retractedAt: new Date('2026-01-01T00:01:00.000Z'),
        totalConfidence: 0.9,
      },
      {
        id: 's-end',
        kind: SignalKind.THREAT,
        action: ThreatAction.END,
        retractedAt: null,
        totalConfidence: 0.99,
      },
      {
        id: 's-keep',
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        retractedAt: null,
        totalConfidence: 0.4,
      },
      {
        id: 'signal-1',
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        retractedAt: null,
        totalConfidence: 0.5,
      },
    ]);
    const results = await service.aggregate(
      signal({
        action: ThreatAction.START,
        totalConfidence: 0.5,
      }),
    );
    expect(results[0].created).toBe(false);
    expect(results[0].event.confidence).toBe(
      new ConfidenceService().calculateEventConfidence([0.4, 0.5]),
    );
  });

  it('does not create a ThreatEvent from a stale unretracted object when the row is already retracted', async () => {
    const stale = signal({
      action: ThreatAction.START,
      retractedAt: null,
    });
    const persisted = signal({
      id: stale.id,
      action: ThreatAction.START,
      retractedAt: new Date('2026-01-01T00:02:00.000Z'),
    });
    const { service, events, evidence, lockOrder } = createService(
      [],
      undefined,
      {
        persistedSignals: [persisted],
      },
    );
    await expect(service.aggregate(stale)).resolves.toEqual([]);
    expect(events.create).not.toHaveBeenCalled();
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).not.toHaveBeenCalled();
    expect(lockOrder).toEqual(['signal:pessimistic_write']);
  });

  it('does not fall back to createEvent when append is skipped because the Signal is retracted', async () => {
    const existing = event({ version: 1 });
    const stale = signal({
      action: ThreatAction.START,
      retractedAt: null,
    });
    const persisted = signal({
      id: stale.id,
      action: ThreatAction.START,
      retractedAt: new Date('2026-01-01T00:02:00.000Z'),
    });
    const { service, events, evidence, lockOrder } = createService(
      [existing],
      undefined,
      { persistedSignals: [persisted] },
    );
    await expect(service.aggregate(stale)).resolves.toEqual([]);
    expect(events.create).not.toHaveBeenCalled();
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).not.toHaveBeenCalled();
    expect(existing.status).toBe(ThreatStatus.ACTIVE);
    expect(existing.version).toBe(1);
    expect(lockOrder).toEqual(['signal:pessimistic_write']);
  });

  it('locks the persisted Signal before the ThreatEvent on append', async () => {
    const existing = event({ version: 1 });
    const { service, lockOrder } = createService([existing]);
    await service.aggregate(signal({ action: ThreatAction.START }));
    // A community signal takes its community lock and its shared state lock.
    expect(lockOrder).toEqual([
      'signal:pessimistic_write',
      'advisory',
      'advisory',
      'event:pessimistic_write',
    ]);
  });

  it('creates one ThreatEvent when two Signals of the same type and community aggregate together', async () => {
    const first = signal({
      id: 'signal-a',
      action: ThreatAction.START,
      totalConfidence: 0.5,
      rawMessage: { sourceId: 'source-a' },
    });
    const second = signal({
      id: 'signal-b',
      action: ThreatAction.START,
      totalConfidence: 0.4,
      rawMessage: { sourceId: 'source-b' },
    });
    const { service, events, evidence } = createService([], undefined, {
      persistedSignals: [first, second],
    });
    const [left, right] = await Promise.all([
      service.aggregate(first),
      service.aggregate(second),
    ]);
    const created = [...left, ...right].filter((item) => item.created);
    const appended = [...left, ...right].filter((item) => !item.created);
    expect(created).toHaveLength(1);
    expect(appended).toHaveLength(1);
    expect(created[0]?.event.id).toBe(appended[0]?.event.id);
    expect(evidence.save).toHaveBeenCalledTimes(2);
    expect(events.save).toHaveBeenCalledTimes(1);
    expect(appended[0]?.event.confidence).toBe(
      new ConfidenceService().calculateEventConfidence([0.5, 0.4]),
    );
  });

  it('creates independent ThreatEvents for the same type in different communities', async () => {
    const first = signal({
      id: 'signal-a',
      action: ThreatAction.START,
      communityIds: ['community-1'],
      rawMessage: { sourceId: 'source-a' },
    });
    const second = signal({
      id: 'signal-b',
      action: ThreatAction.START,
      communityIds: ['community-2'],
      rawMessage: { sourceId: 'source-b' },
    });
    const { service, events } = createService([], undefined, {
      persistedSignals: [first, second],
    });
    const [left, right] = await Promise.all([
      service.aggregate(first),
      service.aggregate(second),
    ]);
    expect(left[0]?.created).toBe(true);
    expect(right[0]?.created).toBe(true);
    expect(left[0]?.event.id).not.toBe(right[0]?.event.id);
    expect(left[0]?.event.communityId).toBe('community-1');
    expect(right[0]?.event.communityId).toBe('community-2');
    expect(events.save).toHaveBeenCalledTimes(2);
  });

  it('appends to the current open Event when the one it saw first is closed while waiting for the aggregation lock', async () => {
    const existing = event({
      id: 'event-1',
      version: 1,
      lastEvidenceAt: new Date(),
    });
    const replacement = event({
      id: 'event-2',
      version: 1,
      lastEvidenceAt: new Date(),
    });
    const openEvents = [existing];
    const holder = signal({
      id: 'signal-holder',
      action: ThreatAction.START,
      totalConfidence: 0.5,
      rawMessage: { sourceId: 'source-holder' },
    });
    const waiter = signal({
      id: 'signal-waiter',
      action: ThreatAction.START,
      totalConfidence: 0.4,
      rawMessage: { sourceId: 'source-waiter' },
    });
    let releaseHolder: (() => void) | undefined;
    const hold = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    let resolveHolderLocked: (() => void) | undefined;
    const holderLockedAt = new Promise<void>((resolve) => {
      resolveHolderLocked = resolve;
    });
    let resolveWaiterWaiting: (() => void) | undefined;
    const waiterWaitingAt = new Promise<void>((resolve) => {
      resolveWaiterWaiting = resolve;
    });
    let holding = true;
    const { service, events, evidence } = createService(openEvents, undefined, {
      persistedSignals: [holder, waiter],
      onAfterAdvisoryLock: async () => {
        if (holding) {
          holding = false;
          resolveHolderLocked?.();
          await hold;
        }
      },
      onAdvisoryLockWait: () => {
        existing.status = ThreatStatus.ENDED;
        existing.endedAt = new Date();
        if (!openEvents.some((row) => row.id === replacement.id)) {
          openEvents.push(replacement);
        }
        resolveWaiterWaiting?.();
      },
    });

    const holderPromise = service.aggregate(holder);
    await holderLockedAt;
    const waiterPromise = service.aggregate(waiter);
    await waiterWaitingAt;
    releaseHolder?.();
    const [holderResult, waiterResult] = await Promise.all([
      holderPromise,
      waiterPromise,
    ]);

    expect(holderResult[0]?.event.id).toBe('event-2');
    expect(waiterResult[0]?.event.id).toBe('event-2');
    expect(holderResult[0]?.created).toBe(false);
    expect(waiterResult[0]?.created).toBe(false);
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).toHaveBeenCalledTimes(2);
    expect(
      openEvents.filter((row) => row.status === ThreatStatus.ACTIVE),
    ).toHaveLength(1);
    expect(existing.status).toBe(ThreatStatus.ENDED);
  });

  it('creates one ThreatEvent when two Signals share a community but one has no stateId', async () => {
    const withState = signal({
      id: 'signal-a',
      action: ThreatAction.START,
      communityIds: ['community-1'],
      stateIds: ['state-1'],
      rawMessage: { sourceId: 'source-a' },
    });
    const withoutState = signal({
      id: 'signal-b',
      action: ThreatAction.START,
      communityIds: ['community-1'],
      stateIds: [],
      rawMessage: { sourceId: 'source-b' },
    });
    const { service, events, evidence } = createService([], undefined, {
      persistedSignals: [withState, withoutState],
    });
    const [left, right] = await Promise.all([
      service.aggregate(withState),
      service.aggregate(withoutState),
    ]);
    const created = [...left, ...right].filter((item) => item.created);
    const appended = [...left, ...right].filter((item) => !item.created);
    expect(created).toHaveLength(1);
    expect(appended).toHaveLength(1);
    expect(created[0]?.event.id).toBe(appended[0]?.event.id);
    expect(events.save).toHaveBeenCalledTimes(1);
    expect(evidence.save).toHaveBeenCalledTimes(2);
  });

  it('does not attach evidence or bump version when the same Signal is aggregated again', async () => {
    const incoming = signal({
      id: 'signal-same',
      action: ThreatAction.START,
      totalConfidence: 0.5,
      rawMessage: { sourceId: 'source-same' },
    });
    const openEvents: ThreatEvent[] = [];
    const { service, events, evidence } = createService(openEvents, undefined, {
      persistedSignals: [incoming],
    });
    const first = await service.aggregate(incoming);
    expect(first).toHaveLength(1);
    expect(first[0]?.created).toBe(true);
    expect(first[0]?.event.version).toBe(1);
    expect(openEvents[0]?.version).toBe(1);
    expect(evidence.save).toHaveBeenCalledTimes(1);

    const second = await service.aggregate(incoming);
    expect(second).toEqual([]);
    expect(events.save).toHaveBeenCalledTimes(1);
    expect(evidence.save).toHaveBeenCalledTimes(1);
    expect(openEvents).toHaveLength(1);
    expect(openEvents[0]?.version).toBe(1);
    expect(openEvents[0]?.confidence).toBe(0.5);
  });

  it('keeps a single Evidence row when the same Signal is aggregated concurrently', async () => {
    const incoming = signal({
      id: 'signal-same',
      action: ThreatAction.START,
      totalConfidence: 0.5,
      rawMessage: { sourceId: 'source-same' },
    });
    const openEvents: ThreatEvent[] = [];
    const { service, events, evidence } = createService(openEvents, undefined, {
      persistedSignals: [incoming],
    });
    const [left, right] = await Promise.all([
      service.aggregate(incoming),
      service.aggregate(incoming),
    ]);
    const results = [...left, ...right];
    expect(results).toHaveLength(1);
    expect(results[0]?.created).toBe(true);
    expect(events.save).toHaveBeenCalledTimes(1);
    expect(evidence.save).toHaveBeenCalledTimes(1);
    expect(openEvents).toHaveLength(1);
    expect(openEvents[0]?.version).toBe(1);
    expect(openEvents[0]?.confidence).toBe(0.5);
  });

  it('does not move a START Signal onto a new Event when it already has evidence on an ENDED Event', async () => {
    const incoming = signal({
      id: 'signal-same',
      action: ThreatAction.START,
      totalConfidence: 0.5,
      rawMessage: { sourceId: 'source-same' },
    });
    const ended = event({
      id: 'ended-1',
      status: ThreatStatus.ENDED,
      endReason: ThreatEndReason.EXPLICIT_SIGNAL,
      version: 2,
    });
    const { service, events, evidence, lockOrder } = createService(
      [ended],
      undefined,
      { persistedSignals: [incoming] },
    );
    await evidence.save({
      threatEventId: ended.id,
      signalId: incoming.id,
      sourceId: 'source-same',
    });
    await expect(service.aggregate(incoming)).resolves.toEqual([]);
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).toHaveBeenCalledTimes(1);
    expect(ended.status).toBe(ThreatStatus.ENDED);
    expect(ended.version).toBe(2);
    expect(lockOrder).toEqual(['signal:pessimistic_write']);
  });

  it('creates a new ACTIVE Event for a Signal revived by an edit whose only evidence is on an Event closed by that edit', async () => {
    const revived = signal({
      id: 'signal-revived',
      action: ThreatAction.START,
      totalConfidence: 0.5,
      retractedAt: null,
      rawMessage: { sourceId: 'source-edit' },
    });
    const closedByEdit = event({
      id: 'ended-by-edit',
      status: ThreatStatus.ENDED,
      endReason: ThreatEndReason.SOURCE_MESSAGE_EDITED,
      version: 2,
    });
    const openEvents = [closedByEdit];
    const { service, events, evidence } = createService(openEvents, undefined, {
      persistedSignals: [revived],
    });
    await evidence.save({
      threatEventId: closedByEdit.id,
      signalId: revived.id,
      sourceId: 'source-edit',
    });

    const first = await service.aggregate(revived);
    expect(first).toHaveLength(1);
    expect(first[0]?.created).toBe(true);
    expect(first[0]?.event.id).not.toBe(closedByEdit.id);
    expect(first[0]?.event.status).toBe(ThreatStatus.ACTIVE);
    expect(closedByEdit.status).toBe(ThreatStatus.ENDED);
    expect(closedByEdit.version).toBe(2);
    expect(evidence.save).toHaveBeenCalledTimes(2);

    // The new evidence is current again: a repeated delivery stays idempotent.
    await expect(service.aggregate(revived)).resolves.toEqual([]);
    expect(events.save).toHaveBeenCalledTimes(1);
    expect(evidence.save).toHaveBeenCalledTimes(2);
  });

  it('treats an Event closed by source message deletion like an edit when the Signal is revived', async () => {
    const revived = signal({
      id: 'signal-revived',
      action: ThreatAction.START,
      retractedAt: null,
      rawMessage: { sourceId: 'source-edit' },
    });
    const closedByDeletion = event({
      id: 'ended-by-deletion',
      status: ThreatStatus.ENDED,
      endReason: ThreatEndReason.SOURCE_MESSAGE_DELETED,
    });
    const { service, evidence } = createService([closedByDeletion], undefined, {
      persistedSignals: [revived],
    });
    await evidence.save({
      threatEventId: closedByDeletion.id,
      signalId: revived.id,
      sourceId: 'source-edit',
    });

    const results = await service.aggregate(revived);
    expect(results).toHaveLength(1);
    expect(results[0]?.created).toBe(true);
  });

  it('keeps a revived Signal idempotent when it still has evidence on an open Event', async () => {
    const revived = signal({
      id: 'signal-revived',
      action: ThreatAction.START,
      retractedAt: null,
      rawMessage: { sourceId: 'source-edit' },
    });
    const closedByEdit = event({
      id: 'ended-by-edit',
      status: ThreatStatus.ENDED,
      endReason: ThreatEndReason.SOURCE_MESSAGE_EDITED,
    });
    const stillOpen = event({ id: 'still-open', version: 4 });
    const { service, events, evidence } = createService(
      [closedByEdit, stillOpen],
      undefined,
      { persistedSignals: [revived] },
    );
    await evidence.save({
      threatEventId: closedByEdit.id,
      signalId: revived.id,
      sourceId: 'source-edit',
    });
    await evidence.save({
      threatEventId: stillOpen.id,
      signalId: revived.id,
      sourceId: 'source-edit',
    });

    await expect(service.aggregate(revived)).resolves.toEqual([]);
    expect(events.save).not.toHaveBeenCalled();
    expect(evidence.save).toHaveBeenCalledTimes(2);
    expect(stillOpen.version).toBe(4);
  });

  it('does not create a phantom parent Event when a revived parent Signal still backs an Event rerouted by a reply', async () => {
    // Parent "flood warning for Port Aldin" opened the Event, a REROUTE reply moved it to
    // Bayside and added its own evidence. Editing the parent with the same
    // claim does not close the Event (the reply still confirms it), so the
    // revived parent Signal must not open a new Event at Port Aldin.
    const rerouted = event({
      id: 'evt-rerouted',
      communityId: 'community-bayside',
      scopeType: ThreatScope.COMMUNITY,
      version: 5,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
      retractedAt: null,
      rawMessage: { sourceId: 'src-parent' },
    });
    const replySignal = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-raw',
      retractedAt: null,
    });
    const openEvents = [rerouted];
    const { service, events, evidence } = createService(openEvents, undefined, {
      persistedSignals: [parentSignal, replySignal],
    });
    await evidence.save({
      threatEventId: rerouted.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    await evidence.save({
      threatEventId: rerouted.id,
      signalId: replySignal.id,
      sourceId: 'src-reply',
    });

    await expect(service.aggregate(parentSignal)).resolves.toEqual([]);
    expect(events.save).not.toHaveBeenCalled();
    expect(openEvents).toHaveLength(1);
    expect(rerouted.communityId).toBe('community-bayside');
    expect(rerouted.version).toBe(5);
  });

  it('lets a REROUTE reply find the parent Event re-created after an A -> B -> A edit', async () => {
    const closedByEdit = event({
      id: 'evt-closed-by-edit',
      communityId: 'community-port-aldin',
      status: ThreatStatus.ENDED,
      endReason: ThreatEndReason.SOURCE_MESSAGE_EDITED,
      scopeType: ThreatScope.COMMUNITY,
    });
    const recreated = event({
      id: 'evt-recreated',
      communityId: 'community-port-aldin',
      scopeType: ThreatScope.COMMUNITY,
      version: 1,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
      retractedAt: null,
    });
    const child = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([closedByEdit, recreated], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: closedByEdit.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    await harness.evidence.save({
      threatEventId: recreated.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });

    const results = await harness.service.aggregate(child);
    expect(results).toHaveLength(1);
    expect(results[0]?.event.id).toBe('evt-recreated');
    expect(results[0]?.event.communityId).toBe('community-bayside');
    expect(closedByEdit.communityId).toBe('community-port-aldin');
  });

  it('moves an ACTIVE parent event to the REROUTE TARGET without changing startedAt', async () => {
    const startedAt = new Date('2026-01-01T00:00:00.000Z');
    const parentEvent = event({
      id: 'evt-port-aldin',
      communityId: 'community-port-aldin',
      startedAt,
      version: 3,
      scopeType: ThreatScope.COMMUNITY,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
      retractedAt: null,
    });
    const child = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-raw',
      movementDirection: MovementDirection.WEST,
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([parentEvent], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: parentEvent.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    const results = await harness.service.aggregate(child);
    expect(results).toHaveLength(1);
    expect(results[0]?.event.id).toBe('evt-port-aldin');
    expect(results[0]?.event.communityId).toBe('community-bayside');
    expect(results[0]?.event.version).toBe(4);
    expect(parentEvent.startedAt).toEqual(startedAt);
    expect(parentEvent.movementDirection).toBe(MovementDirection.WEST);
    expect(results[0]?.created).toBe(false);
  });

  it('creates a new event for ADDITIONAL_THREAT instead of merging with the parent', async () => {
    const parentEvent = event({
      id: 'evt-port-aldin',
      communityId: 'community-port-aldin',
      scopeType: ThreatScope.COMMUNITY,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
    });
    const child = signal({
      id: 'sig-extra',
      action: ThreatAction.START,
      communityIds: ['community-port-aldin'],
      contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([parentEvent], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: parentEvent.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    const results = await harness.service.aggregate(child);
    expect(results).toHaveLength(1);
    expect(results[0]?.created).toBe(true);
    expect(results[0]?.event.id).not.toBe('evt-port-aldin');
    expect(parentEvent.status).toBe(ThreatStatus.ACTIVE);
  });

  it('does not move a STALE parent event on REROUTE', async () => {
    const parentEvent = event({
      id: 'evt-stale',
      communityId: 'community-port-aldin',
      status: ThreatStatus.STALE,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
    });
    const child = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([parentEvent], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: parentEvent.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(parentEvent.communityId).toBe('community-port-aldin');
    expect(parentEvent.status).toBe(ThreatStatus.STALE);
  });

  it('merges into an existing ACTIVE event at the REROUTE TARGET', async () => {
    const sourceStarted = new Date('2026-01-01T00:00:00.000Z');
    const targetStarted = new Date('2026-02-01T00:00:00.000Z');
    const source = event({
      id: 'evt-port-aldin',
      communityId: 'community-port-aldin',
      scopeType: ThreatScope.COMMUNITY,
      version: 2,
      startedAt: sourceStarted,
    });
    const target = event({
      id: 'evt-bayside',
      communityId: 'community-bayside',
      scopeType: ThreatScope.COMMUNITY,
      version: 5,
      startedAt: targetStarted,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
    });
    const child = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([source, target], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: source.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    const results = await harness.service.aggregate(child);
    expect(results).toHaveLength(2);
    expect(results.map((item) => item.event.id).sort()).toEqual([
      'evt-bayside',
      'evt-port-aldin',
    ]);
    expect(new Set(results.map((item) => item.event.id)).size).toBe(2);
    expect(source.status).toBe(ThreatStatus.ENDED);
    expect(source.endReason).toBe(ThreatEndReason.MERGED_REROUTE);
    expect(target.status).toBe(ThreatStatus.ACTIVE);
    expect(target.version).toBe(6);
    expect(target.startedAt).toEqual(targetStarted);
    expect(source.startedAt).toEqual(sourceStarted);
    const evidenceIds = (await harness.evidence.find()).map(
      (row: { signalId: string; threatEventId: string }) =>
        `${row.threatEventId}:${row.signalId}`,
    );
    expect(evidenceIds).toEqual(
      expect.arrayContaining([
        'evt-port-aldin:sig-parent',
        'evt-bayside:sig-parent',
        'evt-bayside:sig-reroute',
      ]),
    );
  });

  it('does not attach duplicate evidence or bump version on repeated REROUTE delivery', async () => {
    const parentEvent = event({
      id: 'evt-port-aldin',
      communityId: 'community-bayside',
      version: 4,
    });
    const child = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([parentEvent], undefined, {
      persistedSignals: [child],
    });
    await harness.evidence.save({
      threatEventId: parentEvent.id,
      signalId: child.id,
      sourceId: 'src-1',
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(parentEvent.version).toBe(4);
  });

  it('does not guess REROUTE when the parent message has no events', async () => {
    const existing = event({
      id: 'evt-port-aldin',
      communityId: 'community-port-aldin',
      version: 3,
    });
    const child = signal({
      id: 'sig-reroute',
      action: ThreatAction.UPDATE,
      communityIds: ['community-bayside'],
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'missing-parent',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([existing], undefined, {
      persistedSignals: [child],
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(existing.communityId).toBe('community-port-aldin');
    expect(existing.version).toBe(3);
  });

  it('does not continue when the CONTINUATION parent is missing', async () => {
    const child = signal({
      id: 'sig-cont',
      action: ThreatAction.UPDATE,
      communityIds: ['community-port-aldin'],
      contextRelation: ClaimContextRelation.CONTINUATION,
      contextRawMessageId: 'missing-parent',
      rawMessage: { sourceId: 'src-1' },
    });
    const open = event({ id: 'other', communityId: 'community-port-aldin' });
    const harness = createService([open], undefined, {
      persistedSignals: [child],
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(harness.events.save).not.toHaveBeenCalled();
    expect(open.status).toBe(ThreatStatus.ACTIVE);
  });

  it('does not continue a STALE parent Event', async () => {
    const parentEvent = event({
      id: 'evt-stale',
      communityId: 'community-port-aldin',
      status: ThreatStatus.STALE,
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
    });
    const child = signal({
      id: 'sig-cont',
      action: ThreatAction.UPDATE,
      communityIds: ['community-port-aldin'],
      contextRelation: ClaimContextRelation.CONTINUATION,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([parentEvent], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: parentEvent.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(parentEvent.status).toBe(ThreatStatus.STALE);
    expect(harness.events.save).not.toHaveBeenCalled();
  });

  it('does not continue when several parent Events match', async () => {
    const first = event({ id: 'evt-a', communityId: 'community-port-aldin' });
    const second = event({ id: 'evt-b', communityId: 'community-port-aldin' });
    const sigA = signal({
      id: 'sig-a',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
    });
    const sigB = signal({
      id: 'sig-b',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      communityIds: ['community-port-aldin'],
    });
    const child = signal({
      id: 'sig-cont',
      action: ThreatAction.UPDATE,
      communityIds: ['community-port-aldin'],
      contextRelation: ClaimContextRelation.CONTINUATION,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([first, second], undefined, {
      persistedSignals: [sigA, sigB, child],
    });
    await harness.evidence.save({
      threatEventId: first.id,
      signalId: sigA.id,
      sourceId: 'src-a',
    });
    await harness.evidence.save({
      threatEventId: second.id,
      signalId: sigB.id,
      sourceId: 'src-b',
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(first.status).toBe(ThreatStatus.ACTIVE);
    expect(second.status).toBe(ThreatStatus.ACTIVE);
    expect(harness.events.save).not.toHaveBeenCalled();
  });

  it('does not continue when the parent threatType is incompatible', async () => {
    const parentEvent = event({
      id: 'evt-flood',
      threatType: ThreatType.FLOOD,
      communityId: 'community-port-aldin',
    });
    const parentSignal = signal({
      id: 'sig-parent',
      action: ThreatAction.START,
      rawMessageId: 'parent-raw',
      threatType: ThreatType.FLOOD,
      communityIds: ['community-port-aldin'],
    });
    const child = signal({
      id: 'sig-cont',
      action: ThreatAction.UPDATE,
      communityIds: ['community-port-aldin'],
      contextRelation: ClaimContextRelation.CONTINUATION,
      contextRawMessageId: 'parent-raw',
      rawMessage: { sourceId: 'src-1' },
    });
    const harness = createService([parentEvent], undefined, {
      persistedSignals: [parentSignal, child],
    });
    await harness.evidence.save({
      threatEventId: parentEvent.id,
      signalId: parentSignal.id,
      sourceId: 'src-parent',
    });
    await expect(harness.service.aggregate(child)).resolves.toEqual([]);
    expect(parentEvent.status).toBe(ThreatStatus.ACTIVE);
    expect(harness.events.save).not.toHaveBeenCalled();
  });
});
