import { Logger } from '@nestjs/common';
import { OfficialAlertLevel } from '../common/enums';
import { OfficialAlertLevelNormalizer } from './official-alert-level';

describe('OfficialAlertLevelNormalizer', () => {
  let warn: jest.SpyInstance;
  let levels: OfficialAlertLevelNormalizer;

  beforeEach(() => {
    levels = new OfficialAlertLevelNormalizer();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('normalizes provider casing to the internal enum', () => {
    expect(levels.normalize('Red')).toBe(OfficialAlertLevel.RED);
    expect(levels.normalize('Yellow')).toBe(OfficialAlertLevel.YELLOW);
    expect(levels.normalize(' yellow ')).toBe(OfficialAlertLevel.YELLOW);
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns null for a missing or empty level', () => {
    expect(levels.normalize(undefined)).toBeNull();
    expect(levels.normalize(null)).toBeNull();
    expect(levels.normalize('')).toBeNull();
    expect(levels.normalize('   ')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns and returns null for a non-empty unknown level', () => {
    expect(levels.normalize('Orange', { regionCode: 'LAKESHIRE' })).toBeNull();

    expect(warn).toHaveBeenCalledTimes(1);
    const [message] = (warn.mock.calls as string[][])[0];
    expect(JSON.parse(message) as Record<string, unknown>).toEqual({
      event: 'official_alert_unknown_alert_level',
      alertLevel: 'Orange',
      regionCode: 'LAKESHIRE',
    });
  });

  it('warns once per distinct unknown value to avoid flooding the log', () => {
    levels.normalize('Orange');
    levels.normalize('orange');
    levels.normalize('Orange');
    expect(warn).toHaveBeenCalledTimes(1);

    levels.normalize('Purple');
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('keeps the warn-once memory per instance', () => {
    levels.normalize('Orange');
    new OfficialAlertLevelNormalizer().normalize('Orange');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
