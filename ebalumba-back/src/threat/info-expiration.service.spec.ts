import { Logger } from '@nestjs/common';
import { InfoEventStatus, InfoHorizon, ThreatScope } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { SseService } from '../delivery/sse.service';
import { InfoExpirationService } from './info-expiration.service';
import { InfoEvent } from './entities/info-event.entity';

const AT = new Date('2026-01-01T00:00:00.000Z');

function expiredRow(id: string, version: number): InfoEvent {
  return {
    id,
    status: InfoEventStatus.EXPIRED,
    scopeType: ThreatScope.STATE,
    countryId: null,
    stateId: 'state-1',
    horizon: InfoHorizon.SHORT_LIVED,
    summary: null,
    lastEvidenceAt: AT,
    expiresAt: AT,
    version,
    createdAt: AT,
    updatedAt: AT,
  };
}

function createService(rows: unknown[]) {
  const query = jest.fn(async () => rows);
  const publishInfoUpdated = jest.fn<Promise<void>, [InfoEvent]>(
    async () => undefined,
  );
  const service = new InfoExpirationService(
    { query } as never,
    { publishInfoUpdated } as unknown as SseService,
    {
      threatExpiration: { checkIntervalMs: () => 10_000 },
    } as unknown as AppConfig,
  );
  return { service, query, publishInfoUpdated };
}

describe('InfoExpirationService', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('publishes later events after one SSE failure and keeps both EXPIRED', async () => {
    const first = expiredRow('info-1', 2);
    const second = expiredRow('info-2', 3);
    const { service, publishInfoUpdated } = createService([first, second]);
    publishInfoUpdated
      .mockRejectedValueOnce(new Error('sse down'))
      .mockResolvedValueOnce(undefined);

    await service.runExpirationPass();

    expect(publishInfoUpdated).toHaveBeenCalledTimes(2);
    expect(publishInfoUpdated).toHaveBeenNthCalledWith(1, first);
    expect(publishInfoUpdated).toHaveBeenNthCalledWith(2, second);
    expect(publishInfoUpdated.mock.calls[1]?.[0].status).toBe(
      InfoEventStatus.EXPIRED,
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"infoEventId":"info-1"'),
    );
  });

  it('maps snake_case RETURNING rows and skips rows without an id, status or horizon', async () => {
    const row = {
      id: 'info-3',
      status: 'EXPIRED',
      scope_type: 'COUNTRY',
      country_id: 'country-arcadia',
      state_id: null,
      horizon: 'LONG_LIVED',
      summary: 'Coastal advisory',
      last_evidence_at: AT.toISOString(),
      expires_at: AT.toISOString(),
      version: '4',
      created_at: AT.toISOString(),
      updated_at: AT.toISOString(),
    };
    const { service, publishInfoUpdated } = createService([
      [row, { status: 'EXPIRED', horizon: 'LONG_LIVED' }, { id: 'x' }],
      3,
    ]);

    await service.runExpirationPass();

    expect(publishInfoUpdated).toHaveBeenCalledTimes(1);
    expect(publishInfoUpdated).toHaveBeenCalledWith({
      id: 'info-3',
      status: InfoEventStatus.EXPIRED,
      scopeType: ThreatScope.COUNTRY,
      countryId: 'country-arcadia',
      stateId: null,
      horizon: InfoHorizon.LONG_LIVED,
      summary: 'Coastal advisory',
      lastEvidenceAt: AT,
      expiresAt: AT,
      version: 4,
      createdAt: AT,
      updatedAt: AT,
    });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"reason":"empty_id"'),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"reason":"missing_status"'),
    );
  });

  it('runs one pass at a time and stops the timer on destroy', async () => {
    jest.useFakeTimers();
    const { service, query } = createService([]);
    await service.start();
    expect(query).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(query).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(query).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});
