import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';

/// Active official alerts that affect the user's selected territory.
///
/// The alerts are matched by the regions they paint, so a community without
/// a direct official region code of its own still sees inherited State and
/// District coverage.
List<OfficialAlertFill> relevantOfficialAlerts({
  required List<OfficialAlertFill> alerts,
  required List<AdminRegion> mapRegions,
  String? communityId,
}) {
  final active = alerts.where((alert) => alert.active).toList(growable: false);
  if (communityId != null && communityId.isNotEmpty) {
    return active
        .where((alert) => alert.paintsRegionId(communityId))
        .toList(growable: false);
  }

  final regionIds = <String>{
    for (final region in mapRegions)
      if (region.id.isNotEmpty) region.id,
  };
  if (regionIds.isEmpty) {
    return const [];
  }

  return active
      .where((alert) => regionIds.any(alert.paintsRegionId))
      .toList(growable: false);
}

/// Every official alert type affecting the user's territory, for the icons
/// next to the region title. Includes the type that colours the map, so the
/// row is a complete list rather than a "what is missing" hint.
List<String> officialAlertStripTypes(
  List<OfficialAlertFill> alerts, {
  OfficialAlertCatalog catalog = const {},
}) {
  final types = <String>{};
  for (final alert in alerts) {
    for (final type in alert.concurrentAlertTypes) {
      final normalized = type.toUpperCase();
      if (normalized.isNotEmpty && normalized != 'UNKNOWN') {
        types.add(normalized);
      }
    }
  }

  final ordered = types.toList()
    ..sort(
      (left, right) => officialAlertPriorityRank(
        left,
        catalog: catalog,
      ).compareTo(officialAlertPriorityRank(right, catalog: catalog)),
    );
  return ordered;
}

String? relevantOfficialAlertLevel(List<OfficialAlertFill> alerts) {
  return aggregateOfficialAlertLevel([
    for (final alert in alerts)
      if (alert.active) alert.effectiveAlertLevel,
  ]);
}

/// Picks the alert that should paint [regionId] when several overlap
/// (e.g. a state-wide and a community alert on the same polygon).
///
/// The catalog type priority decides first, so a high-priority type is never
/// hidden by a more severe low-priority one; severity only breaks ties between
/// alerts of equal type priority. Independent of the order of [alerts].
OfficialAlertFill? highestPriorityOfficialFill(
  Iterable<OfficialAlertFill> alerts,
  String? regionId, {
  OfficialAlertCatalog catalog = const {},
  bool includeOverviewState = true,
}) {
  OfficialAlertFill? best;
  var bestTypeRank = 1 << 30;
  var bestLevelRank = 1 << 30;
  for (final alert in alerts) {
    if (!alert.paintsRegionId(
      regionId,
      includeOverviewState: includeOverviewState,
    )) {
      continue;
    }
    final typeRank = officialAlertPriorityRank(
      alert.alertType,
      catalog: catalog,
    );
    final levelRank = officialAlertLevelRank(alert.effectiveAlertLevel);
    if (best == null ||
        typeRank < bestTypeRank ||
        (typeRank == bestTypeRank && levelRank < bestLevelRank)) {
      best = alert;
      bestTypeRank = typeRank;
      bestLevelRank = levelRank;
    }
  }
  return best;
}

/// The regions whose official alerts concern the user: the [communities] of
/// the selected community's state, the selected state, or every state when
/// none is selected.
List<AdminRegion> officialRelevanceRegions({
  required List<AdminRegion> states,
  required List<AdminRegion> communities,
  String? selectedStateId,
  String? selectedCommunityId,
}) {
  if (selectedCommunityId != null && communities.isNotEmpty) {
    return communities;
  }
  if (selectedStateId == null) {
    return states;
  }
  return [
    for (final state in states)
      if (state.id == selectedStateId) state,
  ];
}

/// Official alert level relevant to the selected territory (see
/// [officialRelevanceRegions]); null when no alert concerns it.
String? relevantOfficialLevelFor(
  List<OfficialAlertFill> alerts, {
  required List<AdminRegion> states,
  required List<AdminRegion> communities,
  String? selectedStateId,
  String? selectedCommunityId,
}) {
  return relevantOfficialAlertLevel(
    relevantOfficialAlerts(
      alerts: alerts,
      mapRegions: officialRelevanceRegions(
        states: states,
        communities: communities,
        selectedStateId: selectedStateId,
        selectedCommunityId: selectedCommunityId,
      ),
      communityId: selectedCommunityId,
    ),
  );
}
