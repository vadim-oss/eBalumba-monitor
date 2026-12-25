import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('paints community when its UUID is in paintTargetRegionIds', () {
    const alert = OfficialAlertFill(
      regionId: 'alert-district',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
      paintTargetRegionIds: ['state-1', 'c1', 'c2'],
    );
    expect(alert.paintsRegionId('c1'), isTrue);
    expect(alert.paintsRegionId('missing'), isFalse);
  });

  test('does not paint the opaque alert id when coverage is empty', () {
    const alert = OfficialAlertFill(
      regionId: 'alert-id',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
    );
    expect(alert.paintsRegionId('alert-id'), isFalse);
  });

  test('inactive alerts do not paint', () {
    const alert = OfficialAlertFill(
      regionId: 'alert-id',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: false,
      paintTargetRegionIds: ['c1'],
    );
    expect(alert.paintsRegionId('c1'), isFalse);
  });

  test('parses public REST payload without official region codes', () {
    final alert = OfficialAlertFill.fromJson(const {
      'id': '11111111-1111-5111-8111-111111111111',
      'alertType': 'SEVERE_WEATHER',
      'color': '#FF6B6B',
      'active': true,
      'alertLevel': 'YELLOW',
      'paintTargetRegionIds': ['state-16', 'community-unmatched'],
      'coverage': [
        {'regionId': 'state-16', 'mode': 'DIRECT'},
        {'regionId': 'community-unmatched', 'mode': 'INHERITED_STATE'},
      ],
      'activeAlerts': [
        {
          'type': 'SEVERE_WEATHER',
          'alertLevel': 'YELLOW',
          'lastUpdate': '2022-04-04T16:45:00Z',
        },
      ],
    });

    expect(alert.regionId, '11111111-1111-5111-8111-111111111111');
    expect(alert.alertLevel, officialAlertLevelYellow);
    expect(alert.paintTargetRegionIds, ['state-16', 'community-unmatched']);
    expect(
      alert.coverage
          .singleWhere((item) => item.regionId == 'community-unmatched')
          .mode,
      OfficialAlertCoverageMode.inheritedState,
    );
    expect(alert.activeAlerts, hasLength(1));
    expect(alert.activeAlerts.first.alertLevel, officialAlertLevelYellow);
    expect(alert.paintsRegionId('community-unmatched'), isTrue);
  });

  test('Yellow alerts repaint the polygon with the shared yellow', () {
    const yellowWeather = OfficialAlertFill(
      regionId: '16',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
      alertLevel: officialAlertLevelYellow,
    );
    expect(yellowWeather.fillColorHex, officialAlertYellowHex);
  });

  test('Red alerts keep the existing per-type colour', () {
    const redWeather = OfficialAlertFill(
      regionId: '16',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
      alertLevel: officialAlertLevelRed,
    );
    const redFlood = OfficialAlertFill(
      regionId: '17',
      alertType: 'FLOOD',
      color: '#2E86DE',
      active: true,
      alertLevel: officialAlertLevelRed,
    );
    expect(redWeather.fillColorHex, '#FF6B6B');
    expect(redFlood.fillColorHex, '#2E86DE');
  });

  test('an alert without a level falls back to Red and keeps its colour', () {
    const withoutLevel = OfficialAlertFill(
      regionId: '16',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
    );
    expect(withoutLevel.effectiveAlertLevel, officialAlertLevelRed);
    expect(withoutLevel.fillColorHex, '#FF6B6B');
  });

  test('uses the primary type level, not the region aggregate', () {
    // Yellow RADIATION + Red INFO: RADIATION wins on type priority, so the fill
    // must follow its Yellow level instead of the RED region aggregate.
    const alert = OfficialAlertFill(
      regionId: '2001',
      alertType: 'RADIATION',
      color: '#F1C40F',
      active: true,
      alertLevel: officialAlertLevelRed,
      activeAlerts: [
        OfficialActiveAlertItem(
          type: 'RADIATION',
          alertLevel: officialAlertLevelYellow,
        ),
        OfficialActiveAlertItem(
          type: 'INFO',
          alertLevel: officialAlertLevelRed,
        ),
      ],
    );
    expect(alert.effectiveAlertLevel, officialAlertLevelYellow);
    expect(alert.fillColorHex, officialAlertYellowHex);
  });

  test('prefers Red when sub-region alerts share the primary type', () {
    const alert = OfficialAlertFill(
      regionId: '2001',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
      activeAlerts: [
        OfficialActiveAlertItem(
          type: 'SEVERE_WEATHER',
          alertLevel: officialAlertLevelYellow,
        ),
        OfficialActiveAlertItem(
          type: 'SEVERE_WEATHER',
          alertLevel: officialAlertLevelRed,
        ),
      ],
    );
    expect(alert.effectiveAlertLevel, officialAlertLevelRed);
    expect(alert.fillColorHex, '#FF6B6B');
  });

  test('derives the level from activeAlerts when the aggregate is missing', () {
    const yellowOnly = OfficialAlertFill(
      regionId: '16',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
      activeAlerts: [
        OfficialActiveAlertItem(
          type: 'SEVERE_WEATHER',
          alertLevel: officialAlertLevelYellow,
        ),
        OfficialActiveAlertItem(
          type: 'FLOOD',
          alertLevel: officialAlertLevelYellow,
        ),
      ],
    );
    expect(yellowOnly.effectiveAlertLevel, officialAlertLevelYellow);
    expect(yellowOnly.fillColorHex, officialAlertYellowHex);
  });
}
