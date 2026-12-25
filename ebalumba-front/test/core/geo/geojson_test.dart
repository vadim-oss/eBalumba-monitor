import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

void main() {
  test('parses MultiPolygon and contains interior point', () {
    final geometry = GeoJsonPolygonGeometry.tryParse({
      'type': 'MultiPolygon',
      'coordinates': [
        [
          [
            [-25.0, 46.0],
            [-24.0, 46.0],
            [-24.0, 47.0],
            [-25.0, 47.0],
            [-25.0, 46.0],
          ],
        ],
      ],
    });

    expect(geometry, isNotNull);
    expect(geometry!.contains(const LatLng(46.5, -24.5)), isTrue);
    expect(geometry.contains(const LatLng(50.0, 20.0)), isFalse);
  });

  test('an unreadable outer ring drops the polygon, not promotes a hole', () {
    final geometry = GeoJsonPolygonGeometry.tryParse({
      'type': 'Polygon',
      'coordinates': [
        [
          [-25.0, 46.0],
          [-24.0, 46.0],
        ],
        [
          [-24.8, 46.2],
          [-24.2, 46.2],
          [-24.2, 46.8],
          [-24.8, 46.2],
        ],
      ],
    });

    expect(geometry, isNull);
  });

  test('coordinates that are not numbers are skipped without throwing', () {
    final geometry = GeoJsonPolygonGeometry.tryParse({
      'type': 'Polygon',
      'coordinates': [
        [
          ['-25.0', 46.0],
          [-25.0, 46.0],
          [-24.0, 46.0],
          [-24.0, 47.0],
          [-25.0, 47.0],
        ],
        [
          ['x', 'y'],
        ],
      ],
    });

    expect(geometry, isNotNull);
    expect(geometry!.polygons.single.outer, hasLength(4));
    expect(geometry.polygons.single.holes, isEmpty);
  });

  test('a point with coordinates that are not numbers is null', () {
    expect(
      parseGeoJsonPoint({
        'type': 'Point',
        'coordinates': ['-24.5', 46.5],
      }),
      isNull,
    );
    expect(
      parseGeoJsonPoint({
        'type': 'Point',
        'coordinates': [-24.5, 46.5],
      }),
      const LatLng(46.5, -24.5),
    );
  });
}
