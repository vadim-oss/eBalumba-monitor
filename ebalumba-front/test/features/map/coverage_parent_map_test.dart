import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/application/map_data_controller.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

GeoJsonPolygonGeometry _box(
  double west,
  double south,
  double east,
  double north,
) {
  return GeoJsonPolygonGeometry.tryParse({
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
  })!;
}

final _arcadiaCity = AdminRegion(
  id: 'arcadia-city',
  name: 'Arcadia City',
  type: 'STATE',
  threatCoverageParentId: 'lakeshire',
  geometry: _box(-25.4, 44.2, -24.8, 44.6),
);

final _lakeshire = AdminRegion(
  id: 'lakeshire',
  name: 'Lakeshire',
  type: 'STATE',
  geometry: _box(-26.8, 43.2, -23.8, 45.5),
);

const _willowbank = AdminRegion(
  id: 'willowbank',
  name: 'Willowbank',
  type: 'COMMUNITY',
  parentId: 'lakeshire',
  center: LatLng(44.51, -24.21),
);

void main() {
  test('reads the coverage parent from the region catalog', () {
    final region = AdminRegion.fromJson({
      'id': 'arcadia-city',
      'name': 'Arcadia City',
      'type': 'STATE',
      'threatCoverageParentId': 'lakeshire',
    });

    expect(region.threatCoverageParentId, 'lakeshire');
    expect(
      AdminRegion.fromJson(region.toJson()).threatCoverageParentId,
      'lakeshire',
    );
  });

  test(
    'Arcadia City fits the map to Lakeshire and loads its communities as map context',
    () async {
      final loaded = <String>[];
      final controller = MapDataController(
        loadStates: ({required bool forceRefresh}) async =>
            RegionCatalog(version: '1', items: [_arcadiaCity, _lakeshire]),
        loadCommunities: (stateId, {required bool forceRefresh}) async {
          loaded.add(stateId);
          return RegionCatalog(
            version: '1',
            items: stateId == 'lakeshire' ? const [_willowbank] : const [],
          );
        },
        readSavedRegion: () async => const SavedRegion(stateId: 'arcadia-city'),
        delay: (_) async {},
      );

      await controller.load();

      expect(loaded, ['arcadia-city', 'lakeshire']);
      expect(controller.state.communities, isEmpty);
      expect(controller.state.contextCommunities.single.id, 'willowbank');
      expect(controller.state.fitBounds?.southWest.latitude, 43.2);
      expect(controller.state.fitBounds?.northEast.longitude, -23.8);
    },
  );

  test('a Lakeshire community event gets a marker for Arcadia City', () {
    final event = ThreatEvent.fromJson({
      'id': 'willowbank-event',
      'threatType': 'STORM_WIND',
      'status': 'ACTIVE',
      'scopeType': 'COMMUNITY',
      'region': {'stateId': 'lakeshire', 'communityId': 'willowbank'},
      'lastEvidenceAt': '2026-10-05T10:00:00Z',
    });

    final clusters = threatClustersFor([event], const [_willowbank]);
    expect(clusters.single.point, _willowbank.center);
    expect(clusters.single.events.single.id, 'willowbank-event');
  });

  test(
    'an Arcadia City event gets a marker at the city centre, not a chip',
    () {
      final event = ThreatEvent.fromJson({
        'id': 'midtown',
        'threatType': 'FLOOD_FLASH',
        'status': 'ACTIVE',
        'scopeType': 'STATE',
        'region': {'stateId': 'arcadia-city', 'stateName': 'Arcadia City'},
        'markerPoint': {
          'type': 'Point',
          'coordinates': [-25.1, 44.4],
        },
        'lastEvidenceAt': '2026-10-05T10:00:00Z',
      });

      expect(event.hasMapMarker, isTrue);
      final clusters = threatClustersFor([event], const []);
      expect(clusters.single.point, const LatLng(44.4, -25.1));
    },
  );
}
