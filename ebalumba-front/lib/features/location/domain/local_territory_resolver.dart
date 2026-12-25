import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:flutter/foundation.dart';
import 'package:latlong2/latlong.dart';

class ResolvedTerritory {
  const ResolvedTerritory({
    required this.stateId,
    required this.stateName,
    this.communityId,
    this.communityName,
  });

  final String stateId;
  final String stateName;
  final String? communityId;
  final String? communityName;
}

/// Resolves a point to region ids on device. The point is not retained.
///
/// A point may fall just outside all polygons: approximate location shifts
/// it by 1–3 km (into the sea on the coast), and borders are simplified.
/// Then the nearest region within [snapToleranceMeters] is used.
class LocalTerritoryResolver {
  const LocalTerritoryResolver({this.snapToleranceMeters = 10000});

  final double snapToleranceMeters;

  Future<ResolvedTerritory?> resolve({
    required double latitude,
    required double longitude,
    required List<AdminRegion> states,
    required Future<List<AdminRegion>> Function(String stateId) communitiesOf,
  }) async {
    final point = LatLng(latitude, longitude);
    final state = _match(point, states);
    if (state == null) {
      if (kDebugMode) {
        debugPrint(
          '[territory] point is farther than '
          '${snapToleranceMeters.round()} m from every state',
        );
      }
      return null;
    }
    final communities = await communitiesOf(state.id);
    final communityMatch = _match(point, communities);
    return ResolvedTerritory(
      stateId: state.id,
      stateName: state.displayName,
      communityId: communityMatch?.id,
      communityName: communityMatch?.displayName,
    );
  }

  /// The region containing [point], else the nearest one within
  /// [snapToleranceMeters].
  AdminRegion? _match(LatLng point, List<AdminRegion> regions) {
    for (final item in regions) {
      if (item.geometry?.contains(point) ?? false) {
        return item;
      }
    }
    AdminRegion? nearest;
    var nearestDistance = double.infinity;
    for (final item in regions) {
      final geometry = item.geometry;
      if (geometry == null || !_nearBounds(point, geometry.bounds())) {
        continue;
      }
      final distance = geometry.distanceToEdgeMeters(point);
      if (distance < nearestDistance) {
        nearest = item;
        nearestDistance = distance;
      }
    }
    if (nearest == null || nearestDistance > snapToleranceMeters) {
      return null;
    }
    if (kDebugMode) {
      debugPrint(
        '[territory] snapped to the nearest region '
        '(${nearestDistance.round()} m outside)',
      );
    }
    return nearest;
  }

  /// Cheap pre-filter: bounds expanded by the tolerance (~1° = 111 km).
  bool _nearBounds(LatLng point, GeoBounds? bounds) {
    if (bounds == null) {
      return false;
    }
    final margin = snapToleranceMeters / 111000 * 2;
    return point.latitude >= bounds.southWest.latitude - margin &&
        point.latitude <= bounds.northEast.latitude + margin &&
        point.longitude >= bounds.southWest.longitude - margin &&
        point.longitude <= bounds.northEast.longitude + margin;
  }
}
