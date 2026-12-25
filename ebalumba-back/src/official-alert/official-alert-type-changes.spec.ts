import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import { OfficialActiveAlertItem } from './official-region-alert.interface';
import {
  detectOfficialAlertTypeChanges,
  officialAlertTypesPresent,
} from './official-alert-type-changes';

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

describe('detectOfficialAlertTypeChanges', () => {
  it('treats a type as cleared only when it leaves activeAlerts', () => {
    expect(
      detectOfficialAlertTypeChanges(
        [item(OfficialAlertType.SEVERE_WEATHER)],
        [],
      ).cleared,
    ).toEqual([OfficialAlertType.SEVERE_WEATHER]);
  });

  it('does not treat Red→Yellow of the same type as a clear', () => {
    expect(
      detectOfficialAlertTypeChanges(
        [item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.RED)],
        [item(OfficialAlertType.SEVERE_WEATHER, OfficialAlertLevel.YELLOW)],
      ),
    ).toEqual({ cleared: [], activated: [] });
  });

  it('clears STORM while OUTAGE remains', () => {
    expect(
      detectOfficialAlertTypeChanges(
        [item(OfficialAlertType.SEVERE_WEATHER), item(OfficialAlertType.FLOOD)],
        [item(OfficialAlertType.FLOOD)],
      ),
    ).toEqual({
      cleared: [OfficialAlertType.SEVERE_WEATHER],
      activated: [],
    });
  });

  it('records reactivation when a type returns', () => {
    expect(
      detectOfficialAlertTypeChanges(
        [],
        [item(OfficialAlertType.SEVERE_WEATHER)],
      ).activated,
    ).toEqual([OfficialAlertType.SEVERE_WEATHER]);
  });

  it('does not treat current.active=false as the definition of a clear', () => {
    expect(
      officialAlertTypesPresent([item(OfficialAlertType.FLOOD)]).has(
        OfficialAlertType.FLOOD,
      ),
    ).toBe(true);
  });
});
