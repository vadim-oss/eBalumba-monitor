import { OfficialAlertType, ThreatType } from '../common/enums';
import { threatTypesClosedByOfficialAlert } from './official-all-clear-mapping';

describe('threatTypesClosedByOfficialAlert', () => {
  it('maps official SEVERE_WEATHER onto the storm family', () => {
    expect(
      threatTypesClosedByOfficialAlert(OfficialAlertType.SEVERE_WEATHER),
    ).toEqual([
      ThreatType.STORM,
      ThreatType.STORM_WIND,
      ThreatType.STORM_TORNADO,
      ThreatType.STORM_LIGHTNING,
      ThreatType.STORM_HAIL,
    ]);
  });

  it('maps official FLOOD onto the flood family', () => {
    expect(threatTypesClosedByOfficialAlert(OfficialAlertType.FLOOD)).toEqual([
      ThreatType.FLOOD,
      ThreatType.FLOOD_FLASH,
      ThreatType.FLOOD_COASTAL,
      ThreatType.FLOOD_RIVER,
      ThreatType.FLOOD_SURGE,
    ]);
  });

  it('maps remaining official types one-to-one and ignores INFO/CUSTOM/UNKNOWN', () => {
    expect(
      threatTypesClosedByOfficialAlert(OfficialAlertType.WILDFIRE),
    ).toEqual([ThreatType.WILDFIRE]);
    expect(threatTypesClosedByOfficialAlert(OfficialAlertType.HAZMAT)).toEqual([
      ThreatType.HAZMAT,
    ]);
    expect(
      threatTypesClosedByOfficialAlert(OfficialAlertType.RADIATION),
    ).toEqual([ThreatType.RADIATION]);
    expect(threatTypesClosedByOfficialAlert(OfficialAlertType.INFO)).toEqual(
      [],
    );
    expect(threatTypesClosedByOfficialAlert(OfficialAlertType.CUSTOM)).toEqual(
      [],
    );
    expect(threatTypesClosedByOfficialAlert(OfficialAlertType.UNKNOWN)).toEqual(
      [],
    );
  });
});
