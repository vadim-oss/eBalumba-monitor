import { Logger } from '@nestjs/common';
import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import type { SseService } from '../delivery/sse.service';
import { OfficialAlertPublisher } from './official-alert.publisher';
import { PersistedOfficialAlertChange } from './official-alert.repository';
import {
  OfficialActiveAlertItem,
  OfficialRegionAlert,
} from './official-region-alert.interface';

function item(
  type: OfficialAlertType,
  alertLevel = OfficialAlertLevel.RED,
): OfficialActiveAlertItem {
  return {
    type,
    alertLevel,
    lastUpdate: '2026-01-01T00:00:00.000Z',
  };
}

function change(
  previous: OfficialActiveAlertItem[],
  current: OfficialActiveAlertItem[],
  at: Date,
): PersistedOfficialAlertChange {
  return {
    previous: { regionCode: 'LAKESHIRE', activeAlerts: previous },
    current: { regionCode: 'LAKESHIRE', updatedAt: at, activeAlerts: current },
  } as unknown as PersistedOfficialAlertChange;
}

function createPublisher() {
  const sse = { publishOfficialAlertUpdated: jest.fn(async () => undefined) };
  const publisher = new OfficialAlertPublisher(sse as unknown as SseService);
  return { publisher, sse };
}

describe('OfficialAlertPublisher', () => {
  let errorLog: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('notifies listeners when a type leaves activeAlerts', async () => {
    const { publisher } = createPublisher();
    const listener = jest.fn(async () => undefined);
    publisher.registerTypeLifecycleListener(listener);
    const at = new Date('2026-01-01T00:10:00.000Z');

    await publisher.announceTypeLifecycle([
      change([item(OfficialAlertType.SEVERE_WEATHER)], [], at),
    ]);

    expect(listener).toHaveBeenCalledWith([
      {
        officialRegionCode: 'LAKESHIRE',
        officialAlertType: OfficialAlertType.SEVERE_WEATHER,
        kind: 'cleared',
        at,
      },
    ]);
  });

  it('stamps a clear with the time of its own type, not the region', async () => {
    const { publisher } = createPublisher();
    const listener = jest.fn(async () => undefined);
    publisher.registerTypeLifecycleListener(listener);
    const regionUpdatedAt = new Date('2026-01-01T00:20:00.000Z');
    const floodClearedAt = '2026-01-01T00:10:00.000Z';
    const persisted = change(
      [item(OfficialAlertType.FLOOD), item(OfficialAlertType.WILDFIRE)],
      [item(OfficialAlertType.WILDFIRE)],
      regionUpdatedAt,
    );
    persisted.current.typeUpdatedAt = {
      [OfficialAlertType.FLOOD]: floodClearedAt,
      [OfficialAlertType.WILDFIRE]: regionUpdatedAt.toISOString(),
    };

    await publisher.announceTypeLifecycle([persisted]);

    expect(listener).toHaveBeenCalledWith([
      {
        officialRegionCode: 'LAKESHIRE',
        officialAlertType: OfficialAlertType.FLOOD,
        kind: 'cleared',
        at: new Date(floodClearedAt),
      },
    ]);
  });

  it('does not notify when only the Red level is removed', async () => {
    const { publisher } = createPublisher();
    const listener = jest.fn(async () => undefined);
    publisher.registerTypeLifecycleListener(listener);

    await publisher.announceTypeLifecycle([
      change(
        [item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED)],
        [item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.YELLOW)],
        new Date('2026-01-01T00:10:00.000Z'),
      ),
    ]);

    expect(listener).not.toHaveBeenCalled();
  });

  it('keeps notifying the other listeners when one fails', async () => {
    const { publisher } = createPublisher();
    const failing = jest.fn(async () => {
      throw new Error('listener down');
    });
    const healthy = jest.fn(async () => undefined);
    publisher.registerTypeLifecycleListener(failing);
    publisher.registerTypeLifecycleListener(healthy);

    await publisher.announceTypeLifecycle([
      change(
        [item(OfficialAlertType.FLOOD)],
        [],
        new Date('2026-01-01T00:10:00.000Z'),
      ),
    ]);

    expect(failing).toHaveBeenCalled();
    expect(healthy).toHaveBeenCalled();
    expect(errorLog).toHaveBeenCalled();
  });

  it('publishes a region as its public SSE projection', async () => {
    const { publisher, sse } = createPublisher();
    const alert = {
      regionCode: 'LAKESHIRE',
      regionName: 'Lakeshire',
      alertType: OfficialAlertType.SEVERE_WEATHER,
      alertLevel: OfficialAlertLevel.RED,
      active: true,
      activeAlerts: [item(OfficialAlertType.SEVERE_WEATHER)],
      color: '#000000',
      label: 'Severe weather',
      paintTargetCodes: ['LAKESHIRE'],
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      version: 3,
    } as unknown as OfficialRegionAlert;

    await publisher.publishRegion(alert, [], 'demo');

    expect(sse.publishOfficialAlertUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ version: 3 }),
    );
  });
});
