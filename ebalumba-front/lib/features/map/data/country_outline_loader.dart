import 'dart:convert';

import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:flutter/services.dart';

/// Reads the bundled country outline once and keeps the parsed geometry.
///
/// The asset is produced by the backend world generator
/// (`npm run seeds:generate`) from the same geometry as the seeded regions.
class CountryOutlineLoader {
  CountryOutlineLoader({Future<String> Function(String assetPath)? readAsset})
    : _readAsset = readAsset ?? rootBundle.loadString;

  static const assetPath = 'assets/map/arcadia_outline.geojson';

  final Future<String> Function(String assetPath) _readAsset;
  GeoJsonPolygonGeometry? _cached;
  Future<GeoJsonPolygonGeometry>? _inFlight;

  Future<GeoJsonPolygonGeometry> load() {
    final cached = _cached;
    if (cached != null) {
      return Future.value(cached);
    }
    return _inFlight ??= _readAndCache();
  }

  Future<GeoJsonPolygonGeometry> _readAndCache() async {
    try {
      final raw = await _readAsset(assetPath);
      final geometry = parseCountryOutline(jsonDecode(raw));
      _cached = geometry;
      return geometry;
    } finally {
      _inFlight = null;
    }
  }
}

/// Accepts a GeoJSON FeatureCollection, Feature, Polygon, or MultiPolygon.
GeoJsonPolygonGeometry parseCountryOutline(Object? raw) {
  final polygons = _polygonsOf(raw);
  if (polygons == null || polygons.isEmpty) {
    throw const FormatException(
      'Country outline must contain Polygon or MultiPolygon geometry',
    );
  }
  return GeoJsonPolygonGeometry(polygons: polygons);
}

List<GeoJsonPolygon>? _polygonsOf(Object? raw) {
  if (raw is! Map) {
    return null;
  }
  switch (raw['type']?.toString()) {
    case 'FeatureCollection':
      return _polygonsOfFeatures(raw['features']);
    case 'Feature':
      return _polygonsOf(raw['geometry']);
    case 'Polygon':
    case 'MultiPolygon':
      return GeoJsonPolygonGeometry.tryParse(raw)?.polygons;
    default:
      return null;
  }
}

List<GeoJsonPolygon>? _polygonsOfFeatures(Object? raw) {
  if (raw is! List || raw.isEmpty) {
    return null;
  }
  final polygons = <GeoJsonPolygon>[];
  for (final feature in raw) {
    final part = _polygonsOf(feature);
    if (part == null || part.isEmpty) {
      return null;
    }
    polygons.addAll(part);
  }
  return polygons;
}
