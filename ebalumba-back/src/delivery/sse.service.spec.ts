import { firstValueFrom } from 'rxjs';
import { filter } from 'rxjs/operators';
import {
  MovementDirection,
  OfficialAlertLevel,
  OfficialAlertType,
  InfoEventStatus,
  InfoHorizon,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { OfficialAlertCoverageMode } from '../official-alert/official-alert-coverage';
import { PublicOfficialAlert } from '../official-alert/official-alert-public';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { InfoEvent } from '../threat/entities/info-event.entity';
import { SSE_HEARTBEAT_INTERVAL_MS, SseService } from './sse.service';
import { SSE_STATS_INTERVAL_MS } from './sse-session-stats';

describe('SseService.publishOfficialAlertUpdated', () => {
  let sse: SseService;

  const alert: PublicOfficialAlert = {
    id: '11111111-1111-5111-8111-111111111111',
    alertType: OfficialAlertType.SEVERE_WEATHER,
    alertLevel: OfficialAlertLevel.YELLOW,
    color: '#FF6B6B',
    label: 'Severe weather warning',
    active: true,
    activeAlerts: [
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.YELLOW,
        lastUpdate: '2026-09-05T19:59:18.900Z',
      },
      {
        type: OfficialAlertType.FLOOD,
        alertLevel: OfficialAlertLevel.RED,
        lastUpdate: '2026-09-05T19:00:00.000Z',
      },
    ],
    paintTargetRegionIds: ['aaaaaaaa-0000-4000-8000-000000000016'],
    coverage: [
      {
        regionId: 'aaaaaaaa-0000-4000-8000-000000000016',
        mode: OfficialAlertCoverageMode.DIRECT,
      },
    ],
    updatedAt: '2026-09-05T19:59:18.900Z',
    version: 7,
  };

  beforeEach(() => {
    sse = new SseService();
    jest.spyOn(sse['logger'], 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    sse.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('streams the aggregated alertLevel and per-alert levels', async () => {
    const received = firstValueFrom(
      sse
        .stream()
        .pipe(filter((event) => event.type === 'official-alert.updated')),
    );

    await sse.publishOfficialAlertUpdated(alert);
    const event = await received;
    const data = event.data as Record<string, unknown>;

    expect(data.alertLevel).toBe(OfficialAlertLevel.YELLOW);
    expect(data).not.toHaveProperty('regionId');
    expect(data).not.toHaveProperty('paintTargetIds');
    expect(data.id).toBe(alert.id);
    expect(data.paintTargetRegionIds).toEqual(alert.paintTargetRegionIds);
    expect(data.activeAlerts).toEqual([
      expect.objectContaining({
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.YELLOW,
      }),
      expect.objectContaining({
        type: OfficialAlertType.FLOOD,
        alertLevel: OfficialAlertLevel.RED,
      }),
    ]);
  });
});

describe('SseService.publishThreatUpdated', () => {
  let sse: SseService;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    sse = new SseService();
    jest.spyOn(sse['logger'], 'log').mockImplementation(() => {});
    errorSpy = jest.spyOn(sse['logger'], 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    sse.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('includes movementDirection in the threat.updated payload', async () => {
    const received = firstValueFrom(
      sse.stream().pipe(filter((event) => event.type === 'threat.updated')),
    );

    await sse.publishThreatUpdated({
      id: 'event-1',
      version: 3,
      threatType: ThreatType.STORM_WIND,
      status: ThreatStatus.ACTIVE,
      stateId: 'state-1',
      communityId: 'community-1',
      confidence: 0.8,
      movementDirection: MovementDirection.WEST,
    } as ThreatEvent);

    const event = await received;
    const data = event.data as Record<string, unknown>;
    expect(data.eventId).toBe('event-1');
    expect(data.eventVersion).toBe(3);
    expect(data.movementDirection).toBe(MovementDirection.WEST);
    expect(data.countryId).toBeNull();
  });

  it('does not send threat.updated when id is empty or version is not a positive integer', async () => {
    const received: Array<{ type?: string }> = [];
    const subscription = sse
      .stream()
      .subscribe((event) => received.push(event));

    await sse.publishThreatUpdated({
      id: '',
      version: 0,
      threatType: ThreatType.STORM_WIND,
      status: ThreatStatus.STALE,
    } as ThreatEvent);
    await sse.publishThreatUpdated({
      id: 'event-1',
      version: 1.5,
      threatType: ThreatType.STORM_WIND,
      status: ThreatStatus.STALE,
    } as ThreatEvent);

    expect(received.filter((event) => event.type === 'threat.updated')).toEqual(
      [],
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"invalid_threat_sse_event"'),
    );
    subscription.unsubscribe();
  });
});

describe('SseService.publishInfoUpdated', () => {
  let sse: SseService;

  beforeEach(() => {
    sse = new SseService();
    jest.spyOn(sse['logger'], 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    sse.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('streams info.updated with id, version, horizon and COUNTRY scope', async () => {
    const received = firstValueFrom(
      sse.stream().pipe(filter((event) => event.type === 'info.updated')),
    );

    await sse.publishInfoUpdated({
      id: 'info-1',
      version: 2,
      status: InfoEventStatus.ACTIVE,
      horizon: InfoHorizon.SHORT_LIVED,
      scopeType: ThreatScope.COUNTRY,
      countryId: 'country-arcadia',
      stateId: null,
    } as InfoEvent);

    const event = await received;
    expect(event.data).toEqual(
      expect.objectContaining({
        eventId: 'info-1',
        eventVersion: 2,
        status: InfoEventStatus.ACTIVE,
        horizon: InfoHorizon.SHORT_LIVED,
        scopeType: ThreatScope.COUNTRY,
        countryId: 'country-arcadia',
      }),
    );
  });
});

describe('SseService timers and session tracking', () => {
  let sse: SseService;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    sse = new SseService();
    logSpy = jest.spyOn(sse['logger'], 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    sse.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function loggedSnapshots(): Array<Record<string, unknown>> {
    return logSpy.mock.calls
      .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
      .filter((entry) => entry.event === 'sse_sessions');
  }

  it('starts no timer before the first subscription', () => {
    expect(jest.getTimerCount()).toBe(0);
  });

  it('sends heartbeats per subscription and clears the timer on unsubscribe', () => {
    const received: Array<{ type?: string }> = [];
    const subscription = sse
      .stream()
      .subscribe((event) => received.push(event));

    jest.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS);
    expect(received.map((event) => event.type)).toEqual(['heartbeat']);

    const timersWhileSubscribed = jest.getTimerCount();
    subscription.unsubscribe();
    expect(jest.getTimerCount()).toBe(timersWhileSubscribed - 1);
    jest.advanceTimersByTime(SSE_HEARTBEAT_INTERVAL_MS);
    expect(received).toHaveLength(1);
  });

  it('logs active subscribers and last-event-id reconnects every stats interval', () => {
    const fresh = sse.stream().subscribe();
    const reconnect = sse.stream('hb:1').subscribe();

    jest.advanceTimersByTime(SSE_STATS_INTERVAL_MS);
    expect(loggedSnapshots()).toEqual([
      expect.objectContaining({
        active: 2,
        opened: 2,
        fresh: 1,
        reconnects: 1,
      }),
    ]);

    fresh.unsubscribe();
    reconnect.unsubscribe();
    jest.advanceTimersByTime(SSE_STATS_INTERVAL_MS);

    expect(loggedSnapshots()[1]).toEqual(
      expect.objectContaining({
        active: 0,
        clientDisconnects: 2,
      }),
    );
  });
});
