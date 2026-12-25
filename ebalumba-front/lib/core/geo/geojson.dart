import 'dart:math' as math;

import 'package:latlong2/latlong.dart';

class GeoBounds {
  const GeoBounds(this.southWest, this.northEast);

  final LatLng southWest;
  final LatLng northEast;

  static GeoBounds fromPoints(List<LatLng> points) {
    var minLat = points.first.latitude;
    var maxLat = points.first.latitude;
    var minLng = points.first.longitude;
    var maxLng = points.first.longitude;
    for (final point in points) {
      if (point.latitude < minLat) minLat = point.latitude;
      if (point.latitude > maxLat) maxLat = point.latitude;
      if (point.longitude < minLng) minLng = point.longitude;
      if (point.longitude > maxLng) maxLng = point.longitude;
    }
    return GeoBounds(LatLng(minLat, minLng), LatLng(maxLat, maxLng));
  }
}

class GeoJsonPolygonGeometry {
  const GeoJsonPolygonGeometry({required this.polygons});

  final List<GeoJsonPolygon> polygons;

  bool get isEmpty => polygons.isEmpty;

  bool contains(LatLng point) {
    for (final polygon in polygons) {
      if (polygon.contains(point)) {
        return true;
      }
    }
    return false;
  }

  /// Approximate distance in meters from [point] to the nearest polygon
  /// edge (outer rings and holes). Meant for short distances (a few km),
  /// e.g. a fix that fell just outside a simplified border or the coastline.
  double distanceToEdgeMeters(LatLng point) {
    var best = double.infinity;
    for (final polygon in polygons) {
      for (final ring in [polygon.outer, ...polygon.holes]) {
        final distance = _distanceToRingMeters(point, ring);
        if (distance < best) {
          best = distance;
        }
      }
    }
    return best;
  }

  GeoBounds? bounds() {
    final points = <LatLng>[];
    for (final polygon in polygons) {
      points.addAll(polygon.outer);
    }
    if (points.isEmpty) {
      return null;
    }
    return GeoBounds.fromPoints(points);
  }

  static GeoJsonPolygonGeometry? tryParse(Object? raw) {
    if (raw is! Map) {
      return null;
    }
    final type = raw['type']?.toString();
    final coordinates = raw['coordinates'];
    if (type == 'Polygon') {
      final polygon = GeoJsonPolygon.tryParse(coordinates);
      if (polygon == null) {
        return null;
      }
      return GeoJsonPolygonGeometry(polygons: [polygon]);
    }
    if (type == 'MultiPolygon' && coordinates is List) {
      final polygons = coordinates
          .map(GeoJsonPolygon.tryParse)
          .whereType<GeoJsonPolygon>()
          .toList();
      if (polygons.isEmpty) {
        return null;
      }
      return GeoJsonPolygonGeometry(polygons: polygons);
    }
    return null;
  }
}

class GeoJsonPolygon {
  const GeoJsonPolygon({required this.outer, required this.holes});

  final List<LatLng> outer;
  final List<List<LatLng>> holes;

  bool contains(LatLng point) {
    if (!_pointInRing(point, outer)) {
      return false;
    }
    for (final hole in holes) {
      if (_pointInRing(point, hole)) {
        return false;
      }
    }
    return true;
  }

  /// Null when the outer ring (the first one) cannot be read; holes that
  /// cannot be read are left out.
  static GeoJsonPolygon? tryParse(Object? raw) {
    if (raw is! List || raw.isEmpty) {
      return null;
    }
    final outer = _parseRing(raw.first);
    if (outer == null) {
      return null;
    }
    return GeoJsonPolygon(
      outer: outer,
      holes: raw.skip(1).map(_parseRing).whereType<List<LatLng>>().toList(),
    );
  }
}

List<LatLng>? _parseRing(Object? raw) {
  if (raw is! List) {
    return null;
  }
  final points = <LatLng>[];
  for (final pair in raw) {
    if (pair is! List || pair.length < 2) {
      continue;
    }
    final lon = pair[0];
    final lat = pair[1];
    if (lon is! num || lat is! num) {
      continue;
    }
    points.add(LatLng(lat.toDouble(), lon.toDouble()));
  }
  return points.length >= 3 ? points : null;
}

bool _pointInRing(LatLng point, List<LatLng> ring) {
  var inside = false;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    final yi = ring[i].latitude;
    final yj = ring[j].latitude;
    final xi = ring[i].longitude;
    final xj = ring[j].longitude;
    final intersects =
        (yi > point.latitude) != (yj > point.latitude) &&
        point.longitude <
            (xj - xi) * (point.latitude - yi) / (yj - yi + 0.0) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

const _earthRadiusMeters = 6371000.0;

/// Point-to-segment distance on a local equirectangular projection around
/// [point]; accurate enough for the few-km snapping it is used for.
double _distanceToRingMeters(LatLng point, List<LatLng> ring) {
  final cosLat = math.cos(point.latitude * math.pi / 180);
  double x(LatLng p) =>
      (p.longitude - point.longitude) *
      math.pi /
      180 *
      cosLat *
      _earthRadiusMeters;
  double y(LatLng p) =>
      (p.latitude - point.latitude) * math.pi / 180 * _earthRadiusMeters;
  var best = double.infinity;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    final ax = x(ring[j]);
    final ay = y(ring[j]);
    final bx = x(ring[i]);
    final by = y(ring[i]);
    final dx = bx - ax;
    final dy = by - ay;
    final lengthSquared = dx * dx + dy * dy;
    var t = lengthSquared == 0 ? 0.0 : -(ax * dx + ay * dy) / lengthSquared;
    t = t.clamp(0.0, 1.0);
    final px = ax + t * dx;
    final py = ay + t * dy;
    final distance = math.sqrt(px * px + py * py);
    if (distance < best) {
      best = distance;
    }
  }
  return best;
}

LatLng? parseGeoJsonPoint(Object? raw) {
  if (raw is! Map || raw['type']?.toString() != 'Point') {
    return null;
  }
  final coordinates = raw['coordinates'];
  if (coordinates is! List || coordinates.length < 2) {
    return null;
  }
  final lon = coordinates[0];
  final lat = coordinates[1];
  if (lon is! num || lat is! num) {
    return null;
  }
  return LatLng(lat.toDouble(), lon.toDouble());
}
