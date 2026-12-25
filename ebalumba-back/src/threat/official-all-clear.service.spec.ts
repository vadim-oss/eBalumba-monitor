import { Logger } from '@nestjs/common';
import {
  OfficialAlertLevel,
  OfficialAlertType,
  ThreatEndReason,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { SseService } from '../delivery/sse.service';
import { OfficialAlertService } from '../official-alert/official-alert.service';
import {
  noticesFromOfficialAlertTypeChanges,
  OfficialAlertTypeLifecycleNotice,
} from '../official-alert/official-alert-type-changes';
import { OfficialAlertClosingTargets } from '../official-alert/official-alert-coverage';
import { OfficialActiveAlertItem } from '../official-alert/official-region-alert.interface';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatOfficialAlertClear } from './entities/threat-official-alert-clear.entity';
import { CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL } from './official-all-clear';
import { ThreatOfficialAllClearService } from './official-all-clear.service';
import { ThreatService } from './threat.service';

const DISTRICT_OFFICIAL_CODE = 'HARBOUR_DISTRICT';
const STATE_OFFICIAL_CODE = 'LAKESHIRE';
const COMMUNITY_OFFICIAL_CODE = 'LAKESHIRE_HARBOUR';
const OVERVIEW_OFFICIAL_CODE = 'overview';
const ARCADIA_CITY_OFFICIAL_CODE = 'ARCADIA_CITY';
const ARCADIA_CITY_UUID = 'bbbbbbbb-0000-4000-8000-000000000031';
const BAD_OFFICIAL_CODE = 'bad-region';
const CLEAR_AT = new Date('2026-01-01T00:10:00.000Z');
const OLD_EVIDENCE_AT = new Date('2026-01-01T00:00:00.000Z');

function activeAlert(
  type: OfficialAlertType,
  alertLevel = OfficialAlertLevel.RED,
): OfficialActiveAlertItem {
  return {
    type,
    alertLevel,
    lastUpdate: '2026-01-01T00:00:00.000Z',
  };
}

function makeEvent(overrides: Partial<ThreatEvent> = {}): ThreatEvent {
  const lastEvidenceAt = overrides.lastEvidenceAt ?? OLD_EVIDENCE_AT;
  return {
    id: 'event-1',
    threatType: ThreatType.STORM_WIND,
    status: ThreatStatus.ACTIVE,
    scopeType: ThreatScope.COMMUNITY,
    countryId: null,
    stateId: 'state-1',
    communityId: 'community-1',
    districtId: null,
    confidence: 0.8,
    startedAt: lastEvidenceAt,
    lastEvidenceAt,
    updatedAt: lastEvidenceAt,
    endedAt: null,
    version: 1,
    ttlMinutes: 45,
    movementDirection: null,
    endReason: null,
    createdAt: lastEvidenceAt,
    ...overrides,
  };
}

function clearNotice(
  overrides: Partial<OfficialAlertTypeLifecycleNotice> = {},
): OfficialAlertTypeLifecycleNotice {
  return {
    officialRegionCode: DISTRICT_OFFICIAL_CODE,
    officialAlertType: OfficialAlertType.SEVERE_WEATHER,
    kind: 'cleared',
    at: CLEAR_AT,
    ...overrides,
  };
}

function activatedNotice(
  overrides: Partial<OfficialAlertTypeLifecycleNotice> = {},
): OfficialAlertTypeLifecycleNotice {
  return {
    officialRegionCode: DISTRICT_OFFICIAL_CODE,
    officialAlertType: OfficialAlertType.SEVERE_WEATHER,
    kind: 'activated',
    at: CLEAR_AT,
    ...overrides,
  };
}

function pendingClear(
  overrides: Partial<ThreatOfficialAlertClear> = {},
): ThreatOfficialAlertClear {
  return {
    id: 'clear-1',
    officialRegionCode: DISTRICT_OFFICIAL_CODE,
    officialAlertType: OfficialAlertType.SEVERE_WEATHER,
    clearedAt: CLEAR_AT,
    createdAt: CLEAR_AT,
    updatedAt: CLEAR_AT,
    ...overrides,
  };
}

function createHarness(options?: {
  events?: ThreatEvent[];
  clears?: ThreatOfficialAlertClear[];
  enabled?: boolean;
  minAgeSec?: number;
  targetsByOfficialCode?: Record<string, OfficialAlertClosingTargets>;
  blocking?: OfficialAlertClosingTargets;
  closingTargetsErrorByOfficialCode?: Record<string, Error>;
}) {
  const eventsStore = [...(options?.events ?? [])];
  const clearsStore: ThreatOfficialAlertClear[] = [...(options?.clears ?? [])];
  const enabled = options?.enabled ?? true;
  const minAgeSec = options?.minAgeSec ?? 300;
  const targetsByOfficialCode: Record<string, OfficialAlertClosingTargets> = {
    [DISTRICT_OFFICIAL_CODE]: {
      stateIds: [],
      communityIds: ['community-1'],
    },
    [STATE_OFFICIAL_CODE]: {
      stateIds: ['state-1'],
      communityIds: ['community-1', 'community-2'],
    },
    [COMMUNITY_OFFICIAL_CODE]: {
      stateIds: [],
      communityIds: ['community-1'],
    },
    [OVERVIEW_OFFICIAL_CODE]: {
      stateIds: [],
      communityIds: [],
    },
    [ARCADIA_CITY_OFFICIAL_CODE]: {
      stateIds: [ARCADIA_CITY_UUID],
      communityIds: [],
    },
    ...(options?.targetsByOfficialCode ?? {}),
  };
  const blocking: OfficialAlertClosingTargets = options?.blocking ?? {
    stateIds: [],
    communityIds: [],
  };

  const query = jest.fn(async (_sql: string, params: unknown[]) => {
    const status = params[0] as ThreatStatus;
    const officialClearAt = new Date(params[1] as string);
    const endReason = params[2] as ThreatEndReason;
    const ids = params[3] as string[];
    const statuses = params[4] as ThreatStatus[];
    const ageSec = params[5] as number;
    const now = new Date();
    const updated: ThreatEvent[] = [];
    for (const event of eventsStore) {
      if (!ids.includes(event.id)) {
        continue;
      }
      if (!statuses.includes(event.status)) {
        continue;
      }
      if (event.lastEvidenceAt.getTime() > officialClearAt.getTime()) {
        continue;
      }
      if (now.getTime() - event.lastEvidenceAt.getTime() < ageSec * 1000) {
        continue;
      }
      event.status = status;
      event.endedAt = officialClearAt;
      event.endReason = endReason;
      event.version += 1;
      event.updatedAt = now;
      updated.push({ ...event });
    }
    return [updated, updated.length];
  });

  const events = {
    query,
    find: jest.fn(async (opts?: { where?: { status?: ThreatStatus } }) => {
      if (opts?.where?.status) {
        return eventsStore.filter(
          (event) => event.status === opts.where?.status,
        );
      }
      return [...eventsStore];
    }),
    createQueryBuilder: jest.fn(() => {
      const state: {
        statuses?: ThreatStatus[];
        threatTypes?: ThreatType[];
        clearedAt?: Date;
        communityIds?: string[];
        stateIds?: string[];
      } = {};
      const qb = {
        where(_sql: string, params: Record<string, unknown>) {
          Object.assign(state, params);
          return qb;
        },
        andWhere(_sql: string, params: Record<string, unknown>) {
          Object.assign(state, params);
          return qb;
        },
        async getMany() {
          return eventsStore.filter((event) => {
            if (state.statuses && !state.statuses.includes(event.status)) {
              return false;
            }
            if (
              state.threatTypes &&
              !state.threatTypes.includes(event.threatType)
            ) {
              return false;
            }
            if (
              state.clearedAt &&
              event.lastEvidenceAt.getTime() > state.clearedAt.getTime()
            ) {
              return false;
            }
            const communityHit = Boolean(
              event.communityId &&
              state.communityIds?.includes(event.communityId),
            );
            const stateHit = Boolean(
              !event.communityId &&
              event.stateId &&
              state.stateIds?.includes(event.stateId),
            );
            return communityHit || stateHit;
          });
        },
      };
      return qb;
    }),
  };

  const clears = {
    find: jest.fn(async () => [...clearsStore]),
    upsert: jest.fn(
      async (row: {
        officialRegionCode: string;
        officialAlertType: OfficialAlertType;
        clearedAt: Date;
      }) => {
        const existing = clearsStore.find(
          (item) =>
            item.officialRegionCode === row.officialRegionCode &&
            item.officialAlertType === row.officialAlertType,
        );
        if (existing) {
          existing.clearedAt = row.clearedAt;
          existing.updatedAt = new Date();
          return;
        }
        clearsStore.push({
          id: `clear-${clearsStore.length + 1}`,
          officialRegionCode: row.officialRegionCode,
          officialAlertType: row.officialAlertType,
          clearedAt: row.clearedAt,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      },
    ),
    remove: jest.fn(async (row: ThreatOfficialAlertClear) => {
      const index = clearsStore.findIndex((item) => item.id === row.id);
      if (index >= 0) {
        clearsStore.splice(index, 1);
      }
    }),
    delete: jest.fn(
      async (where: {
        officialRegionCode: string;
        officialAlertType: OfficialAlertType;
      }) => {
        for (let index = clearsStore.length - 1; index >= 0; index -= 1) {
          const row = clearsStore[index];
          if (
            row &&
            row.officialRegionCode === where.officialRegionCode &&
            row.officialAlertType === where.officialAlertType
          ) {
            clearsStore.splice(index, 1);
          }
        }
      },
    ),
  };

  const sse = {
    publishThreatUpdated: jest.fn(async () => undefined),
  };
  let typeLifecycleListener:
    | ((notices: OfficialAlertTypeLifecycleNotice[]) => Promise<void>)
    | undefined;
  const officialAlerts = {
    registerTypeLifecycleListener: jest.fn(
      (
        listener: (
          notices: OfficialAlertTypeLifecycleNotice[],
        ) => Promise<void>,
      ) => {
        typeLifecycleListener = listener;
      },
    ),
    closingTargets: jest.fn(async (officialRegionCode: string) => {
      const error =
        options?.closingTargetsErrorByOfficialCode?.[officialRegionCode];
      if (error) {
        throw error;
      }
      return (
        targetsByOfficialCode[officialRegionCode] ?? {
          stateIds: [],
          communityIds: [],
        }
      );
    }),
    compatibleActiveClosingTargets: jest.fn(async () => blocking),
  };

  const appConfig = {
    officialAllClear: {
      enabled: () => enabled,
      minAgeSec: () => minAgeSec,
    },
    threatExpiration: {
      checkIntervalMs: () => 10_000,
    },
  } as unknown as AppConfig;

  const service = new ThreatOfficialAllClearService(
    events as never,
    clears as never,
    officialAlerts as unknown as OfficialAlertService,
    sse as unknown as SseService,
    appConfig,
  );
  const threats = new ThreatService(events as never, {} as never);

  return {
    service,
    threats,
    eventsStore,
    clearsStore,
    query,
    sse,
    officialAlerts,
    registeredTypeLifecycleListener: () => {
      if (!typeLifecycleListener) {
        throw new Error('lifecycle listener was not registered');
      }
      return typeLifecycleListener;
    },
    createSibling() {
      const siblingSse = {
        publishThreatUpdated: jest.fn(async () => undefined),
      };
      return {
        service: new ThreatOfficialAllClearService(
          events as never,
          clears as never,
          officialAlerts as unknown as OfficialAlertService,
          siblingSse as unknown as SseService,
          appConfig,
        ),
        sse: siblingSse,
      };
    },
  };
}

describe('ThreatOfficialAllClearService', () => {
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:15:00.000Z'));
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('ends a community STORM_WIND event after an STORM district all-clear', async () => {
    const event = makeEvent();
    const { service, query, sse } = createHarness({ events: [event] });
    await service.handleNotices([clearNotice()]);
    expect(query).toHaveBeenCalledWith(
      CLOSE_BY_OFFICIAL_ALL_CLEAR_SQL,
      expect.arrayContaining([
        ThreatStatus.ENDED,
        ThreatEndReason.OFFICIAL_ALL_CLEAR,
      ]),
    );
    expect(event.status).toBe(ThreatStatus.ENDED);
    expect(event.endedAt).toEqual(CLEAR_AT);
    expect(event.endReason).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
    expect(event.version).toBe(2);
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'event-1',
        status: ThreatStatus.ENDED,
        endReason: ThreatEndReason.OFFICIAL_ALL_CLEAR,
      }),
    );
  });

  it('keeps a young event ACTIVE until MIN_AGE, then ends it', async () => {
    jest.setSystemTime(new Date('2026-01-01T00:02:00.000Z'));
    const event = makeEvent({ lastEvidenceAt: OLD_EVIDENCE_AT });
    const { service, clearsStore, sse } = createHarness({
      events: [event],
      minAgeSec: 300,
    });
    await service.handleNotices([
      clearNotice({ at: new Date('2026-01-01T00:01:00.000Z') }),
    ]);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(clearsStore).toHaveLength(1);
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();

    jest.setSystemTime(new Date('2026-01-01T00:05:00.000Z'));
    await service.runAllClearPass();
    expect(event.status).toBe(ThreatStatus.ENDED);
    expect(event.endReason).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
    expect(clearsStore).toHaveLength(0);
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
  });

  it('does not close after newer evidence than the official clear', async () => {
    const event = makeEvent({
      lastEvidenceAt: new Date('2026-01-01T00:12:00.000Z'),
    });
    const { service, sse, query } = createHarness({ events: [event] });
    await service.handleNotices([clearNotice()]);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(query).not.toHaveBeenCalled();
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
  });

  it('cancels a pending clear when the official type reactivates before MIN_AGE', async () => {
    jest.setSystemTime(new Date('2026-01-01T00:01:00.000Z'));
    const event = makeEvent();
    const { service, clearsStore, sse } = createHarness({ events: [event] });
    await service.handleNotices([
      clearNotice({ at: new Date('2026-01-01T00:01:00.000Z') }),
    ]);
    expect(clearsStore).toHaveLength(1);
    await service.handleNotices([
      activatedNotice({ at: new Date('2026-01-01T00:02:00.000Z') }),
    ]);
    expect(clearsStore).toHaveLength(0);
    jest.setSystemTime(new Date('2026-01-01T00:10:00.000Z'));
    await service.runAllClearPass();
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
  });

  it('does not end a state-wide event from a district all-clear', async () => {
    const event = makeEvent({
      id: 'state-event',
      communityId: null,
      scopeType: ThreatScope.STATE,
    });
    const { service, sse } = createHarness({ events: [event] });
    await service.handleNotices([clearNotice()]);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
  });

  it('does not use OVERVIEW_STATE coverage to close ThreatEvents', async () => {
    const event = makeEvent({
      id: 'state-event',
      communityId: null,
      scopeType: ThreatScope.STATE,
    });
    const { service, sse, query } = createHarness({ events: [event] });
    await service.handleNotices([
      clearNotice({ officialRegionCode: OVERVIEW_OFFICIAL_CODE }),
    ]);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(query).not.toHaveBeenCalled();
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
  });

  it('closes the storm family from a SEVERE_WEATHER all-clear and leaves other types', async () => {
    const storm = makeEvent({ id: 'storm', threatType: ThreatType.STORM });
    const wind = makeEvent({ id: 'wind', threatType: ThreatType.STORM_WIND });
    const outage = makeEvent({
      id: 'outage',
      threatType: ThreatType.OUTAGE,
    });
    const radiation = makeEvent({
      id: 'radiation',
      threatType: ThreatType.RADIATION,
    });
    const { service } = createHarness({
      events: [storm, wind, outage, radiation],
    });
    await service.handleNotices([clearNotice()]);
    expect(storm.status).toBe(ThreatStatus.ENDED);
    expect(wind.status).toBe(ThreatStatus.ENDED);
    expect(outage.status).toBe(ThreatStatus.ACTIVE);
    expect(radiation.status).toBe(ThreatStatus.ACTIVE);
  });

  it('does not treat Red to Yellow of the same official type as an all-clear', async () => {
    const event = makeEvent();
    const notices = noticesFromOfficialAlertTypeChanges({
      officialRegionCode: DISTRICT_OFFICIAL_CODE,
      at: CLEAR_AT,
      previous: [
        activeAlert(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED),
      ],
      current: [
        activeAlert(
          OfficialAlertType.SEVERE_WEATHER,
          OfficialAlertLevel.YELLOW,
        ),
      ],
    });
    expect(notices).toEqual([]);
    const { service, sse, clearsStore } = createHarness({ events: [event] });
    await service.handleNotices(notices);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(clearsStore).toHaveLength(0);
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
  });

  it('closes only storm events when SEVERE_WEATHER leaves and FLOOD remains', async () => {
    const wind = makeEvent({ id: 'wind' });
    const outage = makeEvent({
      id: 'outage',
      threatType: ThreatType.OUTAGE,
    });
    const notices = noticesFromOfficialAlertTypeChanges({
      officialRegionCode: DISTRICT_OFFICIAL_CODE,
      at: CLEAR_AT,
      previous: [
        activeAlert(OfficialAlertType.SEVERE_WEATHER),
        activeAlert(OfficialAlertType.FLOOD),
      ],
      current: [activeAlert(OfficialAlertType.FLOOD)],
    });
    const { service } = createHarness({ events: [wind, outage] });
    await service.handleNotices(notices);
    expect(wind.status).toBe(ThreatStatus.ENDED);
    expect(outage.status).toBe(ThreatStatus.ACTIVE);
  });

  it('refuses to close when another compatible official coverage is still active', async () => {
    const event = makeEvent();
    const { service, sse, clearsStore } = createHarness({
      events: [event],
      blocking: { stateIds: [], communityIds: ['community-1'] },
    });
    await service.handleNotices([clearNotice()]);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
    expect(clearsStore).toHaveLength(1);
  });

  it('publishes one SSE event for a repeated all-clear', async () => {
    const event = makeEvent();
    const first = createHarness({ events: [event] });
    const second = first.createSibling();
    await Promise.all([
      first.service.handleNotices([clearNotice()]),
      second.service.handleNotices([clearNotice()]),
    ]);
    expect(event.status).toBe(ThreatStatus.ENDED);
    expect(event.version).toBe(2);
    expect(
      first.sse.publishThreatUpdated.mock.calls.length +
        second.sse.publishThreatUpdated.mock.calls.length,
    ).toBe(1);
    await first.service.handleNotices([clearNotice()]);
    expect(event.version).toBe(2);
    expect(
      first.sse.publishThreatUpdated.mock.calls.length +
        second.sse.publishThreatUpdated.mock.calls.length,
    ).toBe(1);
  });

  it('restores a pending clear after backend restart', async () => {
    const event = makeEvent();
    const pending = pendingClear();
    const { service, sse, officialAlerts } = createHarness({
      events: [event],
      clears: [pending],
    });
    await service.start();
    try {
      expect(
        officialAlerts.registerTypeLifecycleListener,
      ).not.toHaveBeenCalled();
      expect(event.status).toBe(ThreatStatus.ENDED);
      expect(event.endReason).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
      expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('does nothing while the feature flag is disabled', async () => {
    const event = makeEvent();
    const pending = pendingClear();
    const { service, query, sse, clearsStore, officialAlerts } = createHarness({
      events: [event],
      clears: [pending],
      enabled: false,
    });
    service.subscribeToOfficialAlerts();
    await service.start();
    try {
      await service.handleNotices([clearNotice()]);
      expect(
        officialAlerts.registerTypeLifecycleListener,
      ).toHaveBeenCalledTimes(1);
      expect(event.status).toBe(ThreatStatus.ACTIVE);
      expect(query).not.toHaveBeenCalled();
      expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
      expect(clearsStore).toHaveLength(1);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('omits the ended event from GET /threats/current after the SSE publish', async () => {
    const event = makeEvent();
    const { service, threats, sse } = createHarness({ events: [event] });
    expect(await threats.findCurrent([])).toEqual([event]);
    await service.handleNotices([clearNotice()]);
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    expect(await threats.findCurrent([])).toEqual([]);
  });

  it('captures a startup snapshot all-clear after subscribing and closes after MIN_AGE', async () => {
    jest.setSystemTime(new Date('2026-01-01T00:02:00.000Z'));
    const event = makeEvent();
    const {
      service,
      officialAlerts,
      clearsStore,
      sse,
      registeredTypeLifecycleListener,
    } = createHarness({
      events: [event],
      minAgeSec: 300,
    });
    service.subscribeToOfficialAlerts();
    service.subscribeToOfficialAlerts();
    expect(officialAlerts.registerTypeLifecycleListener).toHaveBeenCalledTimes(
      1,
    );

    const snapshotAt = new Date('2026-01-01T00:01:00.000Z');
    await registeredTypeLifecycleListener()(
      noticesFromOfficialAlertTypeChanges({
        officialRegionCode: DISTRICT_OFFICIAL_CODE,
        at: snapshotAt,
        previous: [activeAlert(OfficialAlertType.SEVERE_WEATHER)],
        current: [],
      }),
    );
    expect(clearsStore).toEqual([
      expect.objectContaining({
        officialRegionCode: DISTRICT_OFFICIAL_CODE,
        officialAlertType: OfficialAlertType.SEVERE_WEATHER,
        clearedAt: snapshotAt,
      }),
    ]);
    expect(event.status).toBe(ThreatStatus.ACTIVE);

    jest.setSystemTime(new Date('2026-01-01T00:06:00.000Z'));
    await service.start();
    try {
      expect(
        officialAlerts.registerTypeLifecycleListener,
      ).toHaveBeenCalledTimes(1);
      expect(event.status).toBe(ThreatStatus.ENDED);
      expect(event.endReason).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
      expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('closes an Arcadia City state-level STORM_WIND event from an official STORM all-clear', async () => {
    const event = makeEvent({
      id: 'arcadia-city-wind',
      communityId: null,
      stateId: ARCADIA_CITY_UUID,
      scopeType: ThreatScope.STATE,
    });
    const { service, sse } = createHarness({ events: [event] });
    await service.handleNotices([
      clearNotice({ officialRegionCode: ARCADIA_CITY_OFFICIAL_CODE }),
    ]);
    expect(event.status).toBe(ThreatStatus.ENDED);
    expect(event.endReason).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
    expect(event.endedAt).toEqual(CLEAR_AT);
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
  });

  it('continues remaining pending clears after one row fails', async () => {
    const failed = makeEvent({
      id: 'failed',
      communityId: 'community-failed',
    });
    const ok = makeEvent({ id: 'ok' });
    const { service, clearsStore, sse } = createHarness({
      events: [failed, ok],
      clears: [
        pendingClear({
          id: 'clear-failed',
          officialRegionCode: BAD_OFFICIAL_CODE,
        }),
        pendingClear({ id: 'clear-ok' }),
      ],
      closingTargetsErrorByOfficialCode: {
        [BAD_OFFICIAL_CODE]: new Error('coverage failed'),
      },
    });

    await service.runAllClearPass();

    expect(failed.status).toBe(ThreatStatus.ACTIVE);
    expect(ok.status).toBe(ThreatStatus.ENDED);
    expect(ok.endReason).toBe(ThreatEndReason.OFFICIAL_ALL_CLEAR);
    expect(clearsStore.map((row) => row.id)).toEqual(['clear-failed']);
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);

    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"official_all_clear_pending_failed"'),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining(`"officialRegionCode":"${BAD_OFFICIAL_CODE}"`),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        `"officialAlertType":"${OfficialAlertType.SEVERE_WEATHER}"`,
      ),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"message":"coverage failed"'),
    );
  });

  it('consumes a pending clear whose code has no closing targets', async () => {
    const event = makeEvent();
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { service, clearsStore, officialAlerts } = createHarness({
      events: [event],
      clears: [
        pendingClear({ id: 'clear-country', officialRegionCode: 'ARCADIA' }),
      ],
    });

    await service.runAllClearPass();
    await service.runAllClearPass();

    expect(clearsStore).toEqual([]);
    expect(officialAlerts.closingTargets).toHaveBeenCalledTimes(1);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"official_all_clear_without_targets"'),
    );
    warnSpy.mockRestore();
  });

  it('records a notice from the listener without waiting for the pass', async () => {
    const event = makeEvent();
    const {
      service,
      clearsStore,
      officialAlerts,
      registeredTypeLifecycleListener,
    } = createHarness({ events: [event] });
    let releaseTargets: () => void = () => {};
    officialAlerts.closingTargets.mockImplementationOnce(
      () =>
        new Promise<OfficialAlertClosingTargets>((resolve) => {
          releaseTargets = () =>
            resolve({ stateIds: [], communityIds: ['community-1'] });
        }),
    );
    service.subscribeToOfficialAlerts();

    await registeredTypeLifecycleListener()([clearNotice()]);

    expect(clearsStore).toHaveLength(1);
    expect(event.status).toBe(ThreatStatus.ACTIVE);
    releaseTargets();
    await service.runAllClearPass();
    expect(event.status).toBe(ThreatStatus.ENDED);
  });

  it('ends the events of a notice that arrives while a pass runs', async () => {
    const event = makeEvent();
    const { service, officialAlerts } = createHarness({ events: [event] });
    let releaseFirst: (targets: OfficialAlertClosingTargets) => void = () => {};
    const firstTargets = new Promise<OfficialAlertClosingTargets>((resolve) => {
      releaseFirst = resolve;
    });
    officialAlerts.closingTargets.mockImplementationOnce(() => firstTargets);
    const first = service.handleNotices([
      clearNotice({ officialRegionCode: BAD_OFFICIAL_CODE }),
    ]);
    const second = service.handleNotices([clearNotice()]);
    releaseFirst({ stateIds: [], communityIds: [] });

    await Promise.all([first, second]);

    expect(event.status).toBe(ThreatStatus.ENDED);
  });
});
