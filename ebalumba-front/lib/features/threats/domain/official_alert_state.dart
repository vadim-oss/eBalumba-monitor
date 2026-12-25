import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';

class OfficialAlertsSnapshot {
  const OfficialAlertsSnapshot({required this.alerts, required this.catalog});

  final List<OfficialAlertFill> alerts;
  final OfficialAlertCatalog catalog;
}

class OfficialAlertState {
  const OfficialAlertState({
    required this.alerts,
    required this.catalog,
    this.fromSnapshot = false,
  });

  final List<OfficialAlertFill> alerts;
  final OfficialAlertCatalog catalog;

  /// True when this state was loaded from `GET /official-alerts/current`
  /// (start, reconnect, manual refresh) and false when a live
  /// `official-alert.updated` event produced it. Only live changes are
  /// announced.
  final bool fromSnapshot;

  static const empty = OfficialAlertState(alerts: [], catalog: {});

  OfficialAlertState withSnapshot(OfficialAlertsSnapshot snapshot) {
    return OfficialAlertState(
      alerts: snapshot.alerts,
      catalog: snapshot.catalog,
      fromSnapshot: true,
    );
  }

  /// Applies an `official-alert.updated` event. The event is parsed like a
  /// snapshot row; fields it leaves out are taken from the catalogue and the
  /// alert already known for the region.
  OfficialAlertState applyUpdate(Map<String, dynamic> data) {
    final regionId = data['id']?.toString() ?? '';
    if (regionId.isEmpty) {
      return this;
    }
    final version = asInt(data['eventVersion']) ?? 0;
    final existingIndex = alerts.indexWhere(
      (alert) => alert.regionId == regionId,
    );
    if (existingIndex >= 0 &&
        version > 0 &&
        alerts[existingIndex].version > version) {
      return this;
    }

    final existing = existingIndex >= 0 ? alerts[existingIndex] : null;
    final alertType = data['alertType']?.toString() ?? 'UNKNOWN';
    final catalogItem = catalog[alertType.toUpperCase()];
    final parsed = OfficialAlertFill.fromJson({
      ...data,
      'id': regionId,
      'version': version,
      'color': data['color'] ?? catalogItem?.color ?? existing?.color,
    });
    final next = OfficialAlertFill(
      regionId: parsed.regionId,
      alertType: parsed.alertType,
      color: parsed.color,
      active: parsed.active,
      alertLevel: parsed.alertLevel,
      version: parsed.version,
      paintTargetRegionIds: parsed.paintTargetRegionIds.isNotEmpty
          ? parsed.paintTargetRegionIds
          : existing?.paintTargetRegionIds ?? const [],
      coverage: parsed.coverage.isNotEmpty
          ? parsed.coverage
          : existing?.coverage ?? const [],
      activeAlerts: parsed.activeAlerts.isNotEmpty
          ? parsed.activeAlerts
          : (parsed.active
                ? [
                    OfficialActiveAlertItem(
                      type: parsed.alertType,
                      alertLevel:
                          parsed.alertLevel ?? defaultOfficialAlertLevel,
                    ),
                  ]
                : existing?.activeAlerts ?? const []),
    );
    final updated = [...alerts];
    if (existingIndex >= 0) {
      updated[existingIndex] = next;
    } else {
      updated.add(next);
    }
    return OfficialAlertState(alerts: updated, catalog: catalog);
  }
}
