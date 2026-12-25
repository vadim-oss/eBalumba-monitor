import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/local_territory_resolver.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const resolver = LocalTerritoryResolver();

  test('precise point resolves to state and community ids only', () async {
    final result = await resolver.resolve(
      latitude: 48.5,
      longitude: -20.0,
      states: [_region('eastmarch', 'Eastmarch', -21, -19, 48, 49)],
      communitiesOf: (stateId) async {
        return [_region('ashford', 'Ashford', -20.5, -19.5, 48.2, 48.8)];
      },
    );

    expect(result?.stateId, 'eastmarch');
    expect(result?.communityId, 'ashford');
  });

  test('missing geometry keeps no guess', () async {
    final result = await resolver.resolve(
      latitude: 50,
      longitude: -25,
      states: const [
        AdminRegion(id: 'lakeshire', name: 'Lakeshire', type: 'STATE'),
      ],
      communitiesOf: (_) async => const [],
    );

    expect(result, isNull);
  });

  test(
    'a point just off the coast snaps to the nearest state and community',
    () async {
      // Box south edge is 46.0; 46.0 - 0.02 is about 2.2 km south, "in the sea".
      final result = await resolver.resolve(
        latitude: 45.98,
        longitude: -24.5,
        states: [
          _region('northfield', 'Northfield', -28, -25, 48, 49.5),
          _region('lakeshire', 'Lakeshire', -26, -24, 46, 48),
        ],
        communitiesOf: (stateId) async => [
          _region('inland', 'Heronsgate', -26, -25.5, 47, 48),
          _region('coast', 'Lakeshire Harbour', -25, -24, 46, 46.5),
        ],
      );

      expect(result?.stateId, 'lakeshire');
      expect(result?.communityId, 'coast');
    },
  );

  test('a point far from every state is not guessed', () async {
    final result = await resolver.resolve(
      latitude: 44.5,
      longitude: -24.5,
      states: [_region('lakeshire', 'Lakeshire', -26, -24, 46, 48)],
      communitiesOf: (_) async => const [],
    );

    expect(result, isNull);
  });

  test(
    'a point inside a state without communities resolves to the state',
    () async {
      final result = await resolver.resolve(
        latitude: 47,
        longitude: -25,
        states: [_region('lakeshire', 'Lakeshire', -26, -24, 46, 48)],
        communitiesOf: (_) async => const [],
      );

      expect(result?.stateId, 'lakeshire');
      expect(result?.stateName, 'Lakeshire');
      expect(result?.communityId, isNull);
    },
  );
}

AdminRegion _region(
  String id,
  String name,
  double west,
  double east,
  double south,
  double north,
) {
  return AdminRegion(
    id: id,
    name: name,
    type: 'STATE',
    geometry: GeoJsonPolygonGeometry.tryParse({
      'type': 'Polygon',
      'coordinates': [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    }),
  );
}
