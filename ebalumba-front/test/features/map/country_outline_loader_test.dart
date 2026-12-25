import 'dart:io';

import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/map/data/country_outline_loader.dart';
import 'package:ebalumba_front/features/map/domain/map_frame.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

void main() {
  test('loads the bundled outline once and covers Arcadia', () async {
    var reads = 0;
    final loader = CountryOutlineLoader(
      readAsset: (assetPath) async {
        reads++;
        expect(assetPath, CountryOutlineLoader.assetPath);
        return File(assetPath).readAsString();
      },
    );

    final first = await loader.load();
    final second = await loader.load();

    expect(reads, 1);
    expect(identical(first, second), isTrue);
    expect(first.polygons, isNotEmpty);

    final bounds = first.bounds();
    expect(bounds, isNotNull);
    expect(bounds!.southWest.longitude, greaterThanOrEqualTo(-30));
    expect(bounds.northEast.longitude, lessThanOrEqualTo(-20));
    expect(bounds.southWest.latitude, greaterThanOrEqualTo(40));
    expect(bounds.northEast.latitude, lessThanOrEqualTo(48));
    // Arcadia City and Lakeshire Harbour lie inside, open ocean does not.
    expect(first.contains(const LatLng(45.02, -23.35)), isTrue);
    expect(first.contains(const LatLng(44.99, -25.09)), isTrue);
    expect(first.contains(const LatLng(39.0, -25.0)), isFalse);

    final center = boundsCenter(bounds);
    expect(
      center.latitude,
      closeTo(
        (bounds.southWest.latitude + bounds.northEast.latitude) / 2,
        1e-9,
      ),
    );
    expect(
      center.longitude,
      closeTo(
        (bounds.southWest.longitude + bounds.northEast.longitude) / 2,
        1e-9,
      ),
    );
  });

  test('country frame is empty for an empty outline', () {
    const empty = GeoJsonPolygonGeometry(polygons: []);
    expect(empty.bounds(), isNull);
  });

  test('parses a Polygon feature and a MultiPolygon geometry', () {
    final polygon = parseCountryOutline({
      'type': 'Feature',
      'geometry': {
        'type': 'Polygon',
        'coordinates': [
          [
            [-26.0, 46.0],
            [-25.0, 46.0],
            [-25.0, 47.0],
            [-26.0, 47.0],
            [-26.0, 46.0],
          ],
        ],
      },
    });
    final multi = parseCountryOutline({
      'type': 'MultiPolygon',
      'coordinates': [
        [
          [
            [-29.0, 42.0],
            [-28.0, 42.0],
            [-28.0, 43.0],
            [-29.0, 43.0],
            [-29.0, 42.0],
          ],
        ],
        [
          [
            [-22.0, 44.5],
            [-21.0, 44.5],
            [-21.0, 45.5],
            [-22.0, 45.5],
            [-22.0, 44.5],
          ],
        ],
      ],
    });

    expect(polygon.contains(const LatLng(46.5, -25.5)), isTrue);
    expect(multi.polygons, hasLength(2));
    expect(multi.contains(const LatLng(44.8, -21.6)), isTrue);
  });

  test('rejects geometry that is not Polygon or MultiPolygon', () {
    expect(
      () => parseCountryOutline({'type': 'FeatureCollection', 'features': []}),
      throwsFormatException,
    );
    expect(
      () => parseCountryOutline({
        'type': 'Feature',
        'geometry': {
          'type': 'LineString',
          'coordinates': [
            [-26.0, 46.0],
            [-25.0, 47.0],
          ],
        },
      }),
      throwsFormatException,
    );
    expect(
      () => parseCountryOutline({
        'type': 'Polygon',
        'coordinates': [
          [
            [-26.0, 46.0],
            [-25.0, 47.0],
          ],
        ],
      }),
      throwsFormatException,
    );
  });

  test('shares one in-flight read and does not cache a failure', () async {
    var reads = 0;
    final loader = CountryOutlineLoader(
      readAsset: (_) async {
        reads++;
        await Future<void>.delayed(const Duration(milliseconds: 20));
        if (reads == 1) {
          throw const FormatException('unreadable outline');
        }
        return '{"type":"Polygon","coordinates":[[[-26,46],[-25,46],[-25,47],[-26,46]]]}';
      },
    );

    final firstAttempt = loader.load();
    final joinedAttempt = loader.load();
    await expectLater(firstAttempt, throwsFormatException);
    await expectLater(joinedAttempt, throwsFormatException);
    expect(reads, 1);

    final geometry = await loader.load();
    expect(geometry.contains(const LatLng(46.2, -25.6)), isTrue);
    expect(reads, 2);
    expect(identical(geometry, await loader.load()), isTrue);
    expect(reads, 2);
  });
}
