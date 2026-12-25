import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import { OfficialRegionAlertEntity } from './entities/official-region-alert.entity';
import { OfficialAlertState } from './official-region-alert.interface';
import { hasStateChanged } from './official-alert.repository';

const UPDATED_AT = new Date('2026-09-05T19:59:18.900Z');

function activeAlert(alertLevel: OfficialAlertLevel) {
  return {
    type: OfficialAlertType.SEVERE_WEATHER,
    alertLevel,
    lastUpdate: '2026-09-05T19:59:18.900Z',
  };
}

function storedRow(
  overrides: Partial<OfficialRegionAlertEntity> = {},
): OfficialRegionAlertEntity {
  return {
    regionCode: 'LAKESHIRE',
    regionName: 'Lakeshire',
    alertType: OfficialAlertType.SEVERE_WEATHER,
    alertLevel: OfficialAlertLevel.YELLOW,
    active: true,
    activeAlerts: [activeAlert(OfficialAlertLevel.YELLOW)],
    updatedAt: UPDATED_AT,
    version: 3,
    ...overrides,
  } as OfficialRegionAlertEntity;
}

function nextState(
  overrides: Partial<OfficialAlertState> = {},
): OfficialAlertState {
  return {
    regionCode: 'LAKESHIRE',
    regionName: 'Lakeshire',
    alertType: OfficialAlertType.SEVERE_WEATHER,
    alertLevel: OfficialAlertLevel.YELLOW,
    active: true,
    activeAlerts: [activeAlert(OfficialAlertLevel.YELLOW)],
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

describe('hasStateChanged', () => {
  it('is false when nothing changed', () => {
    expect(hasStateChanged(storedRow(), nextState())).toBe(false);
  });

  it('detects an escalation from YELLOW to RED for the same alert type', () => {
    const changed = hasStateChanged(
      storedRow(),
      nextState({
        alertLevel: OfficialAlertLevel.RED,
        activeAlerts: [activeAlert(OfficialAlertLevel.RED)],
      }),
    );

    expect(changed).toBe(true);
  });

  it('detects a level change even when activeAlerts JSON is identical', () => {
    const changed = hasStateChanged(
      storedRow({ alertLevel: null }),
      nextState(),
    );

    expect(changed).toBe(true);
  });
});
