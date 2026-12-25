import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { OfficialAlertLevel } from '../../common/enums';
import type { AppConfig } from '../../common/config/app-config.service';
import type { OfficialAlertService } from '../official-alert.service';
import { OfficialAlertChange } from '../official-region-alert.interface';
import {
  DEMO_OFFICIAL_ALERTS_FILE,
  DemoOfficialAlertProvider,
} from './demo-official-alert.provider';

function seedDirWith(events: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'demo-official-alerts-'));
  writeFileSync(
    join(dir, DEMO_OFFICIAL_ALERTS_FILE),
    JSON.stringify({ events }),
  );
  return dir;
}

function createProvider(seedDir: string, loopSec = 600) {
  const upsert = jest.fn((changes: OfficialAlertChange[], _source: string) =>
    Promise.resolve({
      changedRegionCodes: changes.map((item) => item.regionCode),
      skippedRegionCodes: [],
    }),
  );
  const appConfig = {
    officialAlert: { demoLoopSec: () => loopSec },
    seed: { dir: () => seedDir },
  };
  const provider = new DemoOfficialAlertProvider(
    { upsert } as unknown as OfficialAlertService,
    appConfig as unknown as AppConfig,
  );
  return { provider, upsert };
}

function lastLakeshireLevel(upsert: jest.Mock): string | null {
  const calls = upsert.mock.calls as Array<[OfficialAlertChange[], string]>;
  const [changes] = calls[calls.length - 1];
  const lakeshire = changes.find((item) => item.regionCode === 'LAKESHIRE');
  return lakeshire?.active ? lakeshire.level : 'off';
}

describe('DemoOfficialAlertProvider', () => {
  const seedDir = seedDirWith([
    {
      atSec: 0,
      regionCode: 'LAKESHIRE',
      alertType: 'SEVERE_WEATHER',
      level: 'RED',
      active: true,
    },
    {
      atSec: 240,
      regionCode: 'LAKESHIRE',
      alertType: 'SEVERE_WEATHER',
      level: 'YELLOW',
      active: true,
    },
    {
      atSec: 360,
      regionCode: 'LAKESHIRE',
      alertType: 'SEVERE_WEATHER',
      active: false,
    },
  ]);

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-10-06T12:00:00.000Z') });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('applies the loop-start state immediately on start', async () => {
    const { provider, upsert } = createProvider(seedDir);

    await provider.start();

    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][1]).toBe('demo');
    expect(lastLakeshireLevel(upsert)).toBe(OfficialAlertLevel.RED);
    await provider.stop();
  });

  it('follows the timeline and restarts it after the loop', async () => {
    const { provider, upsert } = createProvider(seedDir);
    await provider.start();

    await jest.advanceTimersByTimeAsync(240_000);
    expect(lastLakeshireLevel(upsert)).toBe(OfficialAlertLevel.YELLOW);

    await jest.advanceTimersByTimeAsync(120_000);
    expect(lastLakeshireLevel(upsert)).toBe('off');

    await jest.advanceTimersByTimeAsync(240_000);
    expect(lastLakeshireLevel(upsert)).toBe(OfficialAlertLevel.RED);
    expect(upsert).toHaveBeenCalledTimes(4);
    await provider.stop();
  });

  it('stops ticking after stop()', async () => {
    const { provider, upsert } = createProvider(seedDir);
    await provider.start();
    await provider.stop();

    await jest.advanceTimersByTimeAsync(600_000);

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('keeps ticking when an upsert fails', async () => {
    const { provider, upsert } = createProvider(seedDir);
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    upsert.mockRejectedValueOnce(new Error('database unavailable'));

    await provider.start();
    await jest.advanceTimersByTimeAsync(240_000);

    expect(error).toHaveBeenCalledTimes(1);
    expect(lastLakeshireLevel(upsert)).toBe(OfficialAlertLevel.YELLOW);
    await provider.stop();
  });

  it('does nothing when the timeline file is missing', async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'demo-official-alerts-'));
    const { provider, upsert } = createProvider(emptyDir);
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(emptyDir);

    await provider.start();
    await jest.advanceTimersByTimeAsync(600_000);

    expect(upsert).not.toHaveBeenCalled();
    cwd.mockRestore();
  });
});
