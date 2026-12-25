import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';

class OfficialActiveAlertItem {
  const OfficialActiveAlertItem({
    required this.type,
    this.alertLevel = defaultOfficialAlertLevel,
  });

  final String type;

  /// Severity of this single alert (`RED` / `YELLOW`); Red when absent.
  final String alertLevel;

  factory OfficialActiveAlertItem.fromJson(Map<String, dynamic> json) {
    return OfficialActiveAlertItem(
      type: (json['type']?.toString() ?? 'UNKNOWN').toUpperCase(),
      alertLevel:
          normalizeOfficialAlertLevel(json['alertLevel']) ??
          defaultOfficialAlertLevel,
    );
  }
}

enum OfficialAlertCoverageMode {
  direct,
  inheritedState,
  inheritedDistrict,
  overviewState;

  static OfficialAlertCoverageMode? tryParse(String? value) {
    switch (value?.toUpperCase()) {
      case 'DIRECT':
        return OfficialAlertCoverageMode.direct;
      case 'INHERITED_STATE':
        return OfficialAlertCoverageMode.inheritedState;
      case 'INHERITED_DISTRICT':
        return OfficialAlertCoverageMode.inheritedDistrict;
      case 'OVERVIEW_STATE':
        return OfficialAlertCoverageMode.overviewState;
      default:
        return null;
    }
  }
}

class OfficialAlertCoverage {
  const OfficialAlertCoverage({required this.regionId, required this.mode});

  final String regionId;
  final OfficialAlertCoverageMode mode;

  factory OfficialAlertCoverage.fromJson(Map<String, dynamic> json) {
    return OfficialAlertCoverage(
      regionId: json['regionId']?.toString() ?? '',
      mode:
          OfficialAlertCoverageMode.tryParse(json['mode']?.toString()) ??
          OfficialAlertCoverageMode.direct,
    );
  }
}

class OfficialAlertFill {
  const OfficialAlertFill({
    required this.regionId,
    required this.alertType,
    required this.color,
    required this.active,
    this.alertLevel,
    this.version = 0,
    this.paintTargetRegionIds = const [],
    this.coverage = const [],
    this.activeAlerts = const [],
  });

  /// Opaque backend id for SSE reconciliation, never an official region code.
  final String regionId;
  final String alertType;
  final String color;
  final bool active;

  /// Aggregated severity from the backend; null for inactive regions.
  final String? alertLevel;
  final int version;

  /// Internal `regions.id` UUIDs affected by this official alert.
  final List<String> paintTargetRegionIds;
  final List<OfficialAlertCoverage> coverage;
  final List<OfficialActiveAlertItem> activeAlerts;

  /// Severity of the alert that represents this region on the map, i.e. of the
  /// primary [alertType] chosen by the backend. Red wins when several
  /// sub-region alerts share that type.
  ///
  /// This is deliberately not [alertLevel]: that field is the region-wide
  /// aggregate, so a Red INFO alert would otherwise make a Yellow RADIATION
  /// alert look Red. Falls back to the aggregate and finally to Red when no
  /// alert carries a level.
  String get effectiveAlertLevel {
    final ofPrimaryType = activeAlerts
        .where((item) => item.type == alertType.toUpperCase())
        .map((item) => item.alertLevel);
    return aggregateOfficialAlertLevel(ofPrimaryType) ??
        alertLevel ??
        aggregateOfficialAlertLevel(
          activeAlerts.map((item) => item.alertLevel),
        ) ??
        defaultOfficialAlertLevel;
  }

  /// Map fill colour: one shared yellow for Yellow alerts, the per-type
  /// catalog colour for Red ones.
  String get fillColorHex => officialAlertFillColorHex(
    alertLevel: effectiveAlertLevel,
    typeColorHex: color,
  );

  /// Concurrent official types for this region (falls back to [alertType]).
  List<String> get concurrentAlertTypes {
    if (activeAlerts.isNotEmpty) {
      return activeAlerts
          .map((item) => item.type.toUpperCase())
          .where((type) => type.isNotEmpty)
          .toList(growable: false);
    }
    if (alertType.isEmpty) {
      return const [];
    }
    return [alertType.toUpperCase()];
  }

  bool paintsRegionId(String? regionId, {bool includeOverviewState = true}) {
    if (regionId == null || regionId.isEmpty || !active) {
      return false;
    }
    if (!paintTargetRegionIds.contains(regionId)) {
      return false;
    }
    if (includeOverviewState) {
      return true;
    }
    return !_isOverviewOnly(regionId);
  }

  bool _isOverviewOnly(String regionId) {
    final modes = coverage
        .where((item) => item.regionId == regionId)
        .map((item) => item.mode)
        .toSet();
    return modes.length == 1 &&
        modes.single == OfficialAlertCoverageMode.overviewState;
  }

  factory OfficialAlertFill.fromJson(Map<String, dynamic> json) {
    final targets = asJsonList(json['paintTargetRegionIds'])
        .map((item) => item?.toString() ?? '')
        .where((item) => item.isNotEmpty)
        .toList();
    final regionId = json['id']?.toString() ?? '';
    final activeAlerts = jsonObjectsOf(json['activeAlerts'])
        .map(OfficialActiveAlertItem.fromJson)
        .where((item) => item.type.isNotEmpty)
        .toList(growable: false);
    final coverage = jsonObjectsOf(json['coverage'])
        .map(OfficialAlertCoverage.fromJson)
        .where((item) => item.regionId.isNotEmpty)
        .toList(growable: false);
    return OfficialAlertFill(
      regionId: regionId,
      alertType: json['alertType']?.toString() ?? 'UNKNOWN',
      color: json['color']?.toString() ?? unknownThreatColorHex,
      active: json['active'] == true,
      alertLevel: normalizeOfficialAlertLevel(json['alertLevel']),
      version: asInt(json['version']) ?? 0,
      paintTargetRegionIds: targets,
      coverage: coverage,
      activeAlerts: activeAlerts,
    );
  }
}
