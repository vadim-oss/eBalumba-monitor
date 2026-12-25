import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_state.dart';
import 'package:flutter_test/flutter_test.dart';

const _catalog = <String, OfficialAlertCatalogItem>{
  'SEVERE_WEATHER': OfficialAlertCatalogItem(
    type: 'SEVERE_WEATHER',
    color: '#FF6B6B',
    label: 'Severe weather warning',
    priority: 2,
  ),
};

void main() {
  test('applies SSE update using catalog color', () {
    const state = OfficialAlertState(alerts: [], catalog: _catalog);
    final next = state.applyUpdate({
      'id': 'opaque-18',
      'alertType': 'SEVERE_WEATHER',
      'active': true,
      'eventVersion': 2,
      'paintTargetRegionIds': ['state-18', 'community-951'],
    });
    expect(next.alerts, hasLength(1));
    expect(next.alerts.first.color, '#FF6B6B');
    expect(next.alerts.first.active, isTrue);
    expect(next.alerts.first.version, 2);
    expect(next.alerts.first.paintTargetRegionIds, [
      'state-18',
      'community-951',
    ]);
  });

  test('ignores stale official alert versions', () {
    const state = OfficialAlertState(
      alerts: [
        OfficialAlertFill(
          regionId: '18',
          alertType: 'SEVERE_WEATHER',
          color: '#FF6B6B',
          active: true,
          version: 5,
        ),
      ],
      catalog: _catalog,
    );
    final next = state.applyUpdate({
      'id': '18',
      'alertType': 'SEVERE_WEATHER',
      'active': false,
      'eventVersion': 4,
    });
    expect(next.alerts.first.active, isTrue);
    expect(next.alerts.first.version, 5);
  });

  test('applies alertLevel and per-alert levels from SSE', () {
    const state = OfficialAlertState(alerts: [], catalog: _catalog);
    final next = state.applyUpdate({
      'id': '16',
      'alertType': 'SEVERE_WEATHER',
      'alertLevel': 'YELLOW',
      'active': true,
      'eventVersion': 3,
      'activeAlerts': [
        {
          'type': 'SEVERE_WEATHER',
          'alertLevel': 'YELLOW',
          'lastUpdate': '2026-09-05T19:59:18.900Z',
        },
      ],
    });

    final alert = next.alerts.single;
    expect(alert.alertLevel, officialAlertLevelYellow);
    expect(alert.effectiveAlertLevel, officialAlertLevelYellow);
    expect(alert.fillColorHex, officialAlertYellowHex);
    expect(alert.activeAlerts.single.alertLevel, officialAlertLevelYellow);
  });

  test('SSE without activeAlerts keeps the level on the synthetic item', () {
    const state = OfficialAlertState(alerts: [], catalog: _catalog);
    final next = state.applyUpdate({
      'id': '108',
      'alertType': 'SEVERE_WEATHER',
      'alertLevel': 'Yellow',
      'active': true,
      'eventVersion': 1,
      'updatedAt': '2026-09-05T19:59:18.900Z',
    });

    final alert = next.alerts.single;
    expect(alert.activeAlerts.single.alertLevel, officialAlertLevelYellow);
    expect(alert.fillColorHex, officialAlertYellowHex);
  });

  test('SSE without alertLevel keeps the previous red rendering', () {
    const state = OfficialAlertState(alerts: [], catalog: _catalog);
    final next = state.applyUpdate({
      'id': '18',
      'alertType': 'SEVERE_WEATHER',
      'active': true,
      'eventVersion': 1,
    });

    final alert = next.alerts.single;
    expect(alert.alertLevel, isNull);
    expect(alert.effectiveAlertLevel, officialAlertLevelRed);
    expect(alert.fillColorHex, '#FF6B6B');
  });

  test('clears fill when alert becomes inactive', () {
    const state = OfficialAlertState(
      alerts: [
        OfficialAlertFill(
          regionId: '18',
          alertType: 'SEVERE_WEATHER',
          color: '#FF6B6B',
          active: true,
          version: 1,
        ),
      ],
      catalog: _catalog,
    );
    final next = state.applyUpdate({
      'id': '18',
      'alertType': 'SEVERE_WEATHER',
      'active': false,
      'eventVersion': 2,
    });
    expect(next.alerts.first.active, isFalse);
    expect(next.alerts.first.version, 2);
  });

  test('a snapshot marks the state as loaded, a live update as live', () {
    const fromServer = OfficialAlertsSnapshot(alerts: [], catalog: _catalog);
    final snapshot = OfficialAlertState.empty.withSnapshot(fromServer);
    expect(snapshot.fromSnapshot, isTrue);

    final live = snapshot.applyUpdate({
      'id': 'opaque-18',
      'alertType': 'SEVERE_WEATHER',
      'active': true,
      'eventVersion': 1,
    });
    expect(live.fromSnapshot, isFalse);
    expect(live.withSnapshot(fromServer).fromSnapshot, isTrue);
  });
}
