import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:latlong2/latlong.dart';

/// One map marker: the events of a community at its centre, or the events
/// of a district (events without a community) at the district point.
class ThreatCluster {
  const ThreatCluster({required this.point, required this.events});

  final LatLng point;
  final List<ThreatEvent> events;
}

/// Most severe type first (severity from [catalog]), then the most recent.
List<ThreatEvent> sortThreatEventsBySeverity(
  Iterable<ThreatEvent> events,
  List<ThreatTypeConfig> catalog,
) {
  return events.toList()..sort((left, right) {
    final rank = threatTypeSeverity(
      catalog,
      right.threatType,
    ).compareTo(threatTypeSeverity(catalog, left.threatType));
    if (rank != 0) {
      return rank;
    }
    return right.lastEvidenceAt.compareTo(left.lastEvidenceAt);
  });
}

List<ThreatCluster> threatClustersFor(
  List<ThreatEvent> events,
  List<AdminRegion> regions, {
  List<ThreatTypeConfig> catalog = const [],
}) {
  final byId = {for (final region in regions) region.id: region};
  final grouped = <String, List<ThreatEvent>>{};
  final byDistrict = <String, List<ThreatEvent>>{};
  final districtPoints = <String, LatLng>{};
  for (final event in events) {
    final communityId = event.communityId;
    if (event.isNationwide) {
      continue;
    }
    if (communityId == null || communityId.isEmpty) {
      final point = event.markerPoint;
      if (point == null) {
        continue;
      }
      final districtKey =
          event.districtId ?? '${point.latitude},${point.longitude}';
      byDistrict.putIfAbsent(districtKey, () => []).add(event);
      districtPoints.putIfAbsent(districtKey, () => point);
      continue;
    }
    grouped.putIfAbsent(communityId, () => []).add(event);
  }

  final clusters = <ThreatCluster>[];
  for (final entry in grouped.entries) {
    final point = byId[entry.key]?.center;
    if (point == null) {
      continue;
    }
    clusters.add(
      ThreatCluster(
        point: point,
        events: sortThreatEventsBySeverity(entry.value, catalog),
      ),
    );
  }
  for (final entry in byDistrict.entries) {
    clusters.add(
      ThreatCluster(
        point: districtPoints[entry.key]!,
        events: sortThreatEventsBySeverity(entry.value, catalog),
      ),
    );
  }
  return clusters;
}
