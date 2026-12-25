import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import type { SseService } from '../delivery/sse.service';
import type { Region } from '../geo/entities/region.entity';
import { OfficialRegionAlertEntity } from './entities/official-region-alert.entity';
import { OfficialAlertCoverageMode } from './official-alert-coverage';
import { OfficialAlertRepository } from './official-alert.repository';
import { OfficialAlertService } from './official-alert.service';
import { OfficialAlertPublisher } from './official-alert.publisher';
import { OfficialAlertChange } from './official-region-alert.interface';
import { COVERAGE_IDS, coverageRegions } from './__fixtures__/coverage-regions';

const T0 = new Date('2026-10-06T12:00:00.000Z');
const T1 = new Date('2026-10-06T12:04:00.000Z');
const T2 = new Date('2026-10-06T12:08:00.000Z');

function change(overrides: Partial<OfficialAlertChange>): OfficialAlertChange {
  return {
    regionCode: 'LAKESHIRE',
    alertType: OfficialAlertType.SEVERE_WEATHER,
    level: OfficialAlertLevel.RED,
    active: true,
    occurredAt: T0,
    ...overrides,
  };
}

function createHarness(stored: OfficialRegionAlertEntity[] = []) {
  const rows = new Map(stored.map((row) => [row.regionCode, { ...row }]));
  const alertsRepo = {
    find: jest.fn(
      (options?: { where?: { regionCode?: { value?: string[] } } }) => {
        const codes = options?.where?.regionCode?.value;
        const all = [...rows.values()];
        return Promise.resolve(
          codes ? all.filter((row) => codes.includes(row.regionCode)) : all,
        );
      },
    ),
    create: jest.fn((input: OfficialRegionAlertEntity) => ({ ...input })),
    save: jest.fn((input: OfficialRegionAlertEntity[]) => {
      for (const row of input) {
        rows.set(row.regionCode, { ...row });
      }
      return Promise.resolve(input);
    }),
  };
  const repository = new OfficialAlertRepository(
    alertsRepo as unknown as Repository<OfficialRegionAlertEntity>,
  );
  const sse = { publishOfficialAlertUpdated: jest.fn(() => Promise.resolve()) };
  const regions = {
    find: jest.fn(() => Promise.resolve(coverageRegions())),
  };
  const service = new OfficialAlertService(
    repository,
    new OfficialAlertPublisher(sse as unknown as SseService),
    regions as unknown as Repository<Region>,
  );
  return { service, sse, rows, alertsRepo };
}

describe('OfficialAlertService.upsert', () => {
  let debug: jest.SpyInstance;

  beforeEach(() => {
    debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('persists a new alert, publishes SSE and exposes it as current', async () => {
    const { service, sse, rows } = createHarness();

    const result = await service.upsert([change({})], 'demo');

    expect(result).toEqual({
      changedRegionCodes: ['LAKESHIRE'],
      skippedRegionCodes: [],
    });
    expect(rows.get('LAKESHIRE')).toMatchObject({
      regionName: 'Lakeshire',
      alertType: OfficialAlertType.SEVERE_WEATHER,
      alertLevel: OfficialAlertLevel.RED,
      active: true,
      version: 1,
    });
    expect(sse.publishOfficialAlertUpdated).toHaveBeenCalledTimes(1);

    const [current] = await service.getCurrentPublic();
    expect(current).toMatchObject({
      alertType: OfficialAlertType.SEVERE_WEATHER,
      alertLevel: OfficialAlertLevel.RED,
      label: 'Severe weather warning',
      version: 1,
    });
    expect(current.coverage[0]).toEqual({
      regionId: COVERAGE_IDS.lakeshire,
      mode: OfficialAlertCoverageMode.DIRECT,
    });
    expect(current).not.toHaveProperty('regionCode');
  });

  it('treats a repeated desired state as a no-op', async () => {
    const { service, sse, alertsRepo } = createHarness();
    await service.upsert([change({})], 'demo');
    alertsRepo.save.mockClear();

    const result = await service.upsert([change({ occurredAt: T1 })], 'demo');

    expect(result.changedRegionCodes).toEqual([]);
    expect(alertsRepo.save).not.toHaveBeenCalled();
    expect(sse.publishOfficialAlertUpdated).toHaveBeenCalledTimes(1);
  });

  it('ignores a delivery that occurred before the stored state was last updated', async () => {
    const { service, rows, alertsRepo } = createHarness();
    await service.upsert([change({ occurredAt: T1 })], 'webhook');
    alertsRepo.save.mockClear();

    const lateClear = await service.upsert(
      [change({ active: false, level: null, occurredAt: T0 })],
      'webhook',
    );
    expect(lateClear.changedRegionCodes).toEqual([]);
    expect(alertsRepo.save).not.toHaveBeenCalled();
    expect(rows.get('LAKESHIRE')).toMatchObject({
      alertLevel: OfficialAlertLevel.RED,
      version: 1,
    });

    await service.upsert(
      [change({ active: false, level: null, occurredAt: T2 })],
      'webhook',
    );
    const lateReactivation = await service.upsert(
      [change({ occurredAt: T1 })],
      'webhook',
    );
    expect(lateReactivation.changedRegionCodes).toEqual([]);
    expect(rows.get('LAKESHIRE')).toMatchObject({
      active: false,
      activeAlerts: [],
      version: 2,
    });
  });

  it('keeps the late-delivery watermark per alert type, not per region', async () => {
    const { service, rows } = createHarness();
    await service.upsert(
      [change({ alertType: OfficialAlertType.FLOOD, occurredAt: T2 })],
      'webhook',
    );

    const otherTypeEarlier = await service.upsert(
      [change({ occurredAt: T1 })],
      'webhook',
    );
    expect(otherTypeEarlier.changedRegionCodes).toEqual(['LAKESHIRE']);
    expect(rows.get('LAKESHIRE')).toMatchObject({
      activeAlerts: [
        expect.objectContaining({ type: OfficialAlertType.FLOOD }),
        expect.objectContaining({ type: OfficialAlertType.SEVERE_WEATHER }),
      ],
      typeUpdatedAt: {
        [OfficialAlertType.FLOOD]: T2.toISOString(),
        [OfficialAlertType.SEVERE_WEATHER]: T1.toISOString(),
      },
      updatedAt: T2,
    });

    const lateFloodClear = await service.upsert(
      [
        change({
          alertType: OfficialAlertType.FLOOD,
          active: false,
          level: null,
          occurredAt: T1,
        }),
      ],
      'webhook',
    );
    expect(lateFloodClear.changedRegionCodes).toEqual([]);
  });

  it('bumps the version on a level change and on a clear', async () => {
    const { service, rows } = createHarness();
    await service.upsert([change({})], 'demo');

    await service.upsert(
      [change({ level: OfficialAlertLevel.YELLOW, occurredAt: T1 })],
      'demo',
    );
    expect(rows.get('LAKESHIRE')).toMatchObject({
      alertLevel: OfficialAlertLevel.YELLOW,
      version: 2,
    });

    await service.upsert(
      [change({ active: false, level: null, occurredAt: T1 })],
      'demo',
    );
    expect(rows.get('LAKESHIRE')).toMatchObject({
      active: false,
      alertLevel: null,
      activeAlerts: [],
      version: 3,
    });
  });

  it('keeps concurrent alert types of one region', async () => {
    const { service } = createHarness();
    await service.upsert(
      [
        change({}),
        change({
          alertType: OfficialAlertType.RADIATION,
          level: OfficialAlertLevel.YELLOW,
        }),
      ],
      'webhook',
    );

    const [alert] = service.getCurrent();
    expect(alert.activeAlerts.map((item) => item.type)).toEqual([
      OfficialAlertType.SEVERE_WEATHER,
      OfficialAlertType.RADIATION,
    ]);
    expect(alert.alertType).toBe(OfficialAlertType.RADIATION);
    expect(alert.alertLevel).toBe(OfficialAlertLevel.RED);
    expect(alert.paintTargetCodes).toEqual([
      'LAKESHIRE',
      'LAKESHIRE_HARBOUR',
      'PIER_HEIGHTS',
    ]);
  });

  it('skips unknown region codes and logs each one once at debug level', async () => {
    const { service, sse } = createHarness();

    const first = await service.upsert(
      [change({ regionCode: 'ATLANTIS' }), change({})],
      'demo',
    );
    await service.upsert([change({ regionCode: 'ATLANTIS' })], 'demo');

    expect(first).toEqual({
      changedRegionCodes: ['LAKESHIRE'],
      skippedRegionCodes: ['ATLANTIS'],
    });
    expect(sse.publishOfficialAlertUpdated).toHaveBeenCalledTimes(1);
    const unknownLogs = debug.mock.calls.filter(([message]) =>
      String(message).includes('official_alert_unknown_region_code'),
    );
    expect(unknownLogs).toHaveLength(1);
  });

  it('skips the country code, whose alert would cover no region', async () => {
    const { service, sse } = createHarness();

    const result = await service.upsert(
      [change({ regionCode: 'ARCADIA' })],
      'demo',
    );

    expect(result).toEqual({
      changedRegionCodes: [],
      skippedRegionCodes: ['ARCADIA'],
    });
    expect(sse.publishOfficialAlertUpdated).not.toHaveBeenCalled();
    await expect(
      service.regionCodesWithoutAlerts(['ARCADIA', 'LAKESHIRE', 'ATLANTIS']),
    ).resolves.toEqual(['ARCADIA']);
  });

  it('notifies lifecycle listeners when a type is cleared', async () => {
    const { service } = createHarness();
    const listener = jest.fn(() => Promise.resolve());
    service.registerTypeLifecycleListener(listener);
    await service.upsert([change({})], 'demo');
    listener.mockClear();

    await service.upsert(
      [change({ active: false, level: null, occurredAt: T1 })],
      'demo',
    );

    expect(listener).toHaveBeenCalledWith([
      {
        officialRegionCode: 'LAKESHIRE',
        officialAlertType: OfficialAlertType.SEVERE_WEATHER,
        kind: 'cleared',
        at: T1,
      },
    ]);
  });

  it('loads persisted alerts on bootstrap', async () => {
    const { service } = createHarness([
      {
        regionCode: 'EASTMARCH',
        regionName: 'Eastmarch',
        alertType: OfficialAlertType.FLOOD,
        alertLevel: OfficialAlertLevel.YELLOW,
        active: true,
        activeAlerts: [
          {
            type: OfficialAlertType.FLOOD,
            alertLevel: OfficialAlertLevel.YELLOW,
            lastUpdate: T0.toISOString(),
          },
        ],
        updatedAt: T0,
        version: 4,
      } as OfficialRegionAlertEntity,
    ]);

    await service.restoreState();

    expect(service.getCurrent()).toMatchObject([
      {
        regionCode: 'EASTMARCH',
        alertType: OfficialAlertType.FLOOD,
        color: '#2E86DE',
        version: 4,
      },
    ]);
    expect((await service.getCurrentTree())[0].paintTargetRegionNames).toEqual([
      'Eastmarch',
    ]);
  });

  it('serializes concurrent upserts so no change is lost', async () => {
    const { service, rows } = createHarness();

    await Promise.all([
      service.upsert([change({})], 'webhook'),
      service.upsert(
        [
          change({
            alertType: OfficialAlertType.HAZMAT,
            level: OfficialAlertLevel.YELLOW,
          }),
        ],
        'webhook',
      ),
    ]);

    expect(
      rows.get('LAKESHIRE')?.activeAlerts.map((item) => item.type),
    ).toEqual([OfficialAlertType.SEVERE_WEATHER, OfficialAlertType.HAZMAT]);
    expect(rows.get('LAKESHIRE')?.version).toBe(2);
  });
});
