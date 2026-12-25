import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import { OfficialAlertCoverageMode } from './official-alert-coverage';
import { toPublicOfficialAlert } from './official-alert-public';
import { OfficialRegionAlert } from './official-region-alert.interface';

describe('toPublicOfficialAlert', () => {
  const alert: OfficialRegionAlert = {
    regionCode: 'LAKESHIRE',
    regionName: 'Lakeshire',
    alertType: OfficialAlertType.SEVERE_WEATHER,
    alertLevel: OfficialAlertLevel.RED,
    color: '#FF6B6B',
    label: 'Severe weather warning',
    active: true,
    activeAlerts: [
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.RED,
        lastUpdate: '2026-09-07T00:00:00.000Z',
      },
    ],
    paintTargetCodes: ['LAKESHIRE', 'LAKESHIRE_HARBOUR'],
    updatedAt: new Date('2026-09-07T00:00:00.000Z'),
    version: 3,
  };

  it('omits official region codes and maps coverage onto paintTargetRegionIds', () => {
    const coverage = [
      {
        regionId: 'state-lakeshire',
        mode: OfficialAlertCoverageMode.DIRECT,
      },
      {
        regionId: 'community-01',
        mode: OfficialAlertCoverageMode.INHERITED_STATE,
      },
    ];
    const publicAlert = toPublicOfficialAlert(alert, coverage);

    expect(publicAlert).not.toHaveProperty('regionCode');
    expect(publicAlert).not.toHaveProperty('paintTargetCodes');
    expect(publicAlert).not.toHaveProperty('regionName');
    expect(JSON.stringify(publicAlert)).not.toContain('LAKESHIRE');
    expect(publicAlert.activeAlerts).toEqual([
      {
        type: OfficialAlertType.SEVERE_WEATHER,
        alertLevel: OfficialAlertLevel.RED,
        lastUpdate: '2026-09-07T00:00:00.000Z',
      },
    ]);
    expect(publicAlert.paintTargetRegionIds).toEqual([
      'state-lakeshire',
      'community-01',
    ]);
    expect(publicAlert.coverage).toEqual(coverage);
    expect(publicAlert.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('keeps concurrent state and district coverages as two public alerts', () => {
    const stateAlert = toPublicOfficialAlert(alert, [
      {
        regionId: 'community-01',
        mode: OfficialAlertCoverageMode.INHERITED_STATE,
      },
    ]);
    const districtAlert = toPublicOfficialAlert(
      {
        ...alert,
        regionCode: 'HARBOUR_DISTRICT',
        alertType: OfficialAlertType.FLOOD,
        alertLevel: OfficialAlertLevel.YELLOW,
      },
      [
        {
          regionId: 'community-01',
          mode: OfficialAlertCoverageMode.INHERITED_DISTRICT,
        },
      ],
    );

    expect(stateAlert.id).not.toBe(districtAlert.id);
    expect(stateAlert.coverage[0]).toEqual({
      regionId: 'community-01',
      mode: OfficialAlertCoverageMode.INHERITED_STATE,
    });
    expect(districtAlert.coverage[0]).toEqual({
      regionId: 'community-01',
      mode: OfficialAlertCoverageMode.INHERITED_DISTRICT,
    });
  });
});
