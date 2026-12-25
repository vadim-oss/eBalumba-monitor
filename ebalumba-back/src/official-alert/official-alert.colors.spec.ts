import { OfficialAlertType } from '../common/enums';
import {
  OFFICIAL_ALERT_TYPE_PRIORITY,
  officialAlertTypePriorityRank,
} from './official-alert.colors';

describe('official-alert.colors priority', () => {
  it('ranks radiation highest and unknown lowest', () => {
    expect(officialAlertTypePriorityRank(OfficialAlertType.RADIATION)).toBe(0);
    expect(
      officialAlertTypePriorityRank(OfficialAlertType.SEVERE_WEATHER),
    ).toBe(2);
    expect(officialAlertTypePriorityRank(OfficialAlertType.UNKNOWN)).toBe(
      OFFICIAL_ALERT_TYPE_PRIORITY.length - 1,
    );
  });

  it('keeps priority list covering every official alert type', () => {
    const all = new Set(Object.values(OfficialAlertType));
    expect(new Set(OFFICIAL_ALERT_TYPE_PRIORITY)).toEqual(all);
  });
});
