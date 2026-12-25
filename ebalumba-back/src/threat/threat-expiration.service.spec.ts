import { Logger } from '@nestjs/common';
import { ThreatScope, ThreatStatus, ThreatType } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { SseService } from '../delivery/sse.service';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import {
  EXPIRE_ACTIVE_THREATS_SQL,
  ThreatExpirationService,
} from './threat-expiration.service';
import { ThreatTypeTtlConfigError } from './threat-ttl';

function completeConfigs(): ThreatTypeConfig[] {
  return Object.values(ThreatType).map(
    (id) =>
      ({
        id,
        defaultTtlMinutes: 45,
      }) as ThreatTypeConfig,
  );
}

function expiredRow(overrides: Partial<ThreatEvent> = {}): ThreatEvent {
  return {
    id: 'event-1',
    threatType: ThreatType.STORM_WIND,
    status: ThreatStatus.STALE,
    scopeType: ThreatScope.COMMUNITY,
    countryId: null,
    stateId: 'state-1',
    communityId: 'community-1',
    districtId: null,
    confidence: 0.8,
    startedAt: new Date('2026-01-01T00:00:00.000Z'),
    lastEvidenceAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:01:00.000Z'),
    endedAt: null,
    version: 2,
    ttlMinutes: 1,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    endReason: null,
    ...overrides,
    movementDirection: overrides.movementDirection ?? null,
  };
}

function createService(options?: {
  rows?: ThreatEvent[] | (() => Promise<ThreatEvent[]>);
  configs?: ThreatTypeConfig[];
}) {
  const query = jest.fn<Promise<unknown>, [string, unknown[]]>(async () => {
    const rows = options?.rows;
    if (typeof rows === 'function') {
      return rows();
    }
    return rows ?? [];
  });
  const events = { query };
  const typeConfigs = {
    find: jest.fn(async () => options?.configs ?? completeConfigs()),
  };
  const sse = {
    publishThreatUpdated: jest.fn<Promise<void>, [ThreatEvent]>(
      async () => undefined,
    ),
  };
  const service = new ThreatExpirationService(
    events as never,
    typeConfigs as never,
    sse as unknown as SseService,
    {
      threatExpiration: {
        checkIntervalMs: () => 10_000,
      },
    } as unknown as AppConfig,
  );
  return { service, query, sse, typeConfigs };
}

describe('ThreatExpirationService', () => {
  let logSpy: jest.SpyInstance;
  let debugSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    debugSpy = jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    logSpy.mockRestore();
    debugSpy.mockRestore();
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  it('refuses to start when TTL configs are incomplete', async () => {
    const { service, query } = createService({
      configs: completeConfigs().filter(
        (config) => config.id !== ThreatType.STORM_WIND,
      ),
    });
    await expect(service.start()).rejects.toBeInstanceOf(
      ThreatTypeTtlConfigError,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('expires overdue ACTIVE events after backend start', async () => {
    const expired = expiredRow();
    const { service, query, sse } = createService({ rows: [expired] });
    await service.start();
    try {
      expect(query).toHaveBeenCalledWith(EXPIRE_ACTIVE_THREATS_SQL, [
        ThreatStatus.STALE,
        ThreatStatus.ACTIVE,
      ]);
      expect(query.mock.calls[0][0]).toContain('FOR UPDATE SKIP LOCKED');
      expect(query.mock.calls[0][0]).toContain(
        "last_evidence_at + (ttl_minutes * INTERVAL '1 minute') <= NOW()",
      );
      expect(query.mock.calls[0][0]).toContain('version = event.version + 1');
      expect(query.mock.calls[0][0]).toContain(
        'event.movement_direction AS "movementDirection"',
      );
      expect(query.mock.calls[0][0]).not.toMatch(/ended_at\s*=/);
      expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
      expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'event-1',
          status: ThreatStatus.STALE,
          version: 2,
          endedAt: null,
        }),
      );
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"threat_expiration_completed"'),
      );
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('"expiredCount":1'),
      );
    } finally {
      service.onModuleDestroy();
    }
  });

  it('does not publish when no ACTIVE event is overdue', async () => {
    const { service, sse } = createService({ rows: [] });
    await service.start();
    try {
      expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
    } finally {
      service.onModuleDestroy();
    }
  });

  it('does not republish an already STALE event on a later pass', async () => {
    const expired = expiredRow();
    const { service, query, sse } = createService();
    query.mockResolvedValueOnce([expired]).mockResolvedValue([]);
    await service.start();
    await service.runExpirationPass();
    try {
      expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('maps a TypeORM UPDATE tuple [[expiredRow], 1] to one SSE event', async () => {
    const expired = expiredRow();
    const { service, query, sse } = createService();
    query.mockResolvedValue([[expired], 1]);
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'event-1',
        status: ThreatStatus.STALE,
        version: 2,
      }),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('"expiredCount":1'),
    );
  });

  it('does not publish TypeORM [[], 0] as events', async () => {
    const { service, query, sse } = createService();
    query.mockResolvedValue([[], 0]);
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
    // An idle pass is reported at debug level only.
    expect(logSpy).not.toHaveBeenCalled();
    expect(debugSpy).toHaveBeenCalledWith(
      expect.stringContaining('"expiredCount":0'),
    );
  });

  it('maps a TypeORM UPDATE tuple [[row1, row2], 2] to two events', async () => {
    const first = expiredRow({ id: 'event-1' });
    const second = expiredRow({ id: 'event-2' });
    const { service, query, sse } = createService();
    query.mockResolvedValue([[first, second], 2]);
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(2);
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'event-1' }),
    );
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'event-2' }),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('"expiredCount":2'),
    );
  });

  it('rejects a malformed returned row and does not publish it', async () => {
    const { service, query, sse } = createService();
    query.mockResolvedValue([[{ id: '', version: 0 }], 1]);
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"threat_event_row_invalid"'),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"reason":"empty_id"'),
    );
    expect(debugSpy).toHaveBeenCalledWith(
      expect.stringContaining('"expiredCount":0'),
    );
  });

  it('does not publish :0 on a later empty TypeORM expiration pass', async () => {
    const expired = expiredRow();
    const { service, query, sse } = createService();
    query.mockResolvedValueOnce([[expired], 1]).mockResolvedValue([[], 0]);
    await service.runExpirationPass();
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'event-1', version: 2 }),
    );
  });

  it('does not run two expiration passes at once', async () => {
    let release!: (rows: ThreatEvent[]) => void;
    const { service, query, sse } = createService();
    query.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = service.runExpirationPass();
    const second = service.runExpirationPass();
    release([]);
    await Promise.all([first, second]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(sse.publishThreatUpdated).not.toHaveBeenCalled();
  });

  it('keeps checking after a failed pass', async () => {
    jest.useFakeTimers();
    const { service, query } = createService();
    query.mockRejectedValueOnce(new Error('db down')).mockResolvedValue([]);
    await service.start();
    expect(query).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"threat_expiration_failed"'),
    );
    await jest.advanceTimersByTimeAsync(10_000);
    expect(query).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });

  it('clears the timer on shutdown', async () => {
    jest.useFakeTimers();
    const { service, query } = createService({ rows: [] });
    await service.start();
    expect(query).toHaveBeenCalledTimes(1);
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('logs an SSE delivery failure with the event id', async () => {
    const expired = expiredRow();
    const { service, sse } = createService({ rows: [expired] });
    sse.publishThreatUpdated.mockRejectedValueOnce(new Error('sse down'));
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"event":"threat_expiration_publish_failed"'),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"threatEventId":"event-1"'),
    );
  });

  it('continues publishing later events after one delivery failure', async () => {
    const first = expiredRow({ id: 'event-1' });
    const second = expiredRow({ id: 'event-2' });
    const { service, sse } = createService({ rows: [first, second] });
    sse.publishThreatUpdated.mockImplementation(async (event: ThreatEvent) => {
      if (event.id === 'event-1') {
        throw new Error('sse down');
      }
    });
    await service.runExpirationPass();
    expect(sse.publishThreatUpdated).toHaveBeenCalledTimes(2);
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'event-2' }),
    );
  });
});
