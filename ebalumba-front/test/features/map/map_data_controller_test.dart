import 'package:dio/dio.dart';
import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/data/geo_repository.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/application/map_data_controller.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('becomes ready only after usable state geometry is loaded', () async {
    final communityForces = <bool>[];
    final controller = _controller(
      saved: const SavedRegion(
        stateId: 'lakeshire',
        communityId: 'lakeshire-harbour',
      ),
      loadCommunities: (stateId, {required bool forceRefresh}) async {
        expect(stateId, 'lakeshire');
        communityForces.add(forceRefresh);
        return RegionCatalog(version: '1', items: [_community()]);
      },
    );

    await controller.load();

    expect(controller.state.phase, MapDataPhase.ready);
    expect(controller.state.hasUsableGeometry, isTrue);
    expect(controller.state.title, 'Lakeshire');
    expect(controller.state.selectedStateId, 'lakeshire');
    expect(controller.state.selectedCommunityId, 'lakeshire-harbour');
    expect(
      controller.state.communities.single.id,
      'lakeshire-harbour-community',
    );
    expect(controller.state.fitBounds?.southWest.latitude, 46);
    expect(communityForces, [false]);
  });

  test('does not become ready when geometry is missing', () async {
    final delays = <Duration>[];
    final phases = <MapDataPhase>[];
    var calls = 0;
    final controller = _controller(
      loadStates: ({required bool forceRefresh}) async {
        calls++;
        return const RegionCatalog(
          version: '1',
          items: [
            AdminRegion(id: 'lakeshire', name: 'Lakeshire', type: 'STATE'),
          ],
        );
      },
      delay: (duration) async => delays.add(duration),
    );
    controller.onState = (next) => phases.add(next.phase);

    await controller.load();

    expect(calls, mapDataMaxAttempts);
    expect(delays, mapDataRetryDelays);
    expect(phases, contains(MapDataPhase.recovering));
    expect(phases.last, MapDataPhase.failure);
    expect(controller.state.phase, MapDataPhase.failure);
    expect(controller.state.hasUsableGeometry, isFalse);
    expect(controller.state.error, isA<MapGeometryUnavailable>());
  });

  test(
    'deduplicates in-flight loads and then applies one force refresh',
    () async {
      final forces = <bool>[];
      var inFlight = 0;
      var maxInFlight = 0;
      final controller = _controller(
        loadStates: ({required bool forceRefresh}) async {
          inFlight++;
          if (inFlight > maxInFlight) {
            maxInFlight = inFlight;
          }
          await Future<void>.delayed(Duration.zero);
          inFlight--;
          forces.add(forceRefresh);
          return _states();
        },
      );

      final first = controller.load();
      final second = controller.load();
      final refresh = controller.refresh();
      await Future.wait([first, second, refresh]);

      expect(maxInFlight, 1);
      expect(forces, [false, true]);
      expect(controller.state.phase, MapDataPhase.ready);
    },
  );

  test(
    'refresh forces one reload and keeps the last ready map on failure',
    () async {
      final forces = <bool>[];
      var calls = 0;
      final controller = _controller(
        saved: const SavedRegion(stateId: 'lakeshire'),
        loadStates: ({required bool forceRefresh}) async {
          calls++;
          forces.add(forceRefresh);
          if (calls > 1) {
            throw Exception('offline');
          }
          return _states();
        },
      );

      await controller.load();
      await controller.refresh();

      expect(forces, [false, true]);
      expect(calls, 2);
      expect(controller.state.phase, MapDataPhase.ready);
      expect(controller.state.selectedStateId, 'lakeshire');
      expect(controller.state.error, isNull);
    },
  );

  test('retry after failure loads geometry without a tight loop', () async {
    var calls = 0;
    final controller = _controller(
      loadStates: ({required bool forceRefresh}) async {
        calls++;
        if (calls <= mapDataMaxAttempts) {
          throw Exception('offline');
        }
        return _states();
      },
      delay: (_) async {},
    );

    await controller.load();
    expect(controller.state.phase, MapDataPhase.failure);

    await controller.load();

    expect(controller.state.phase, MapDataPhase.ready);
    expect(calls, mapDataMaxAttempts + 1);
    expect(controller.state.error, isNull);
  });

  test('community failure still leaves usable state geometry ready', () async {
    final controller = _controller(
      saved: const SavedRegion(stateId: 'lakeshire'),
      loadCommunities: (stateId, {required bool forceRefresh}) async {
        throw Exception('communities offline');
      },
    );

    await controller.load();

    expect(controller.state.phase, MapDataPhase.ready);
    expect(controller.state.states.single.id, 'lakeshire');
    expect(controller.state.communities, isEmpty);
    expect(controller.state.selectedStateId, 'lakeshire');
  });

  test('mapDataProvider load reads regions through GeoRepository', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({
      'state_id': 'lakeshire',
      'current_community_id': 'lakeshire-harbour',
    });
    final geo = _StubGeoRepository();
    final container = ProviderContainer(
      overrides: [geoRepositoryProvider.overrideWithValue(geo)],
    );
    addTearDown(container.dispose);

    await container.read(mapDataProvider.notifier).load();

    final state = container.read(mapDataProvider);
    expect(geo.stateCalls, 1);
    expect(geo.communityCalls, 1);
    expect(geo.lastStateForce, isFalse);
    expect(state.phase, MapDataPhase.ready);
    expect(state.selectedStateId, 'lakeshire');
    expect(state.selectedCommunityId, 'lakeshire-harbour');
    expect(state.title, 'Lakeshire');
  });

  test('a saved region change re-selects the home map territory', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    SharedPreferences.setMockInitialValues({'state_id': 'lakeshire'});
    final container = ProviderContainer(
      overrides: [
        geoRepositoryProvider.overrideWithValue(_TwoStatesGeoRepository()),
      ],
    );
    addTearDown(container.dispose);
    container.listen(mapDataProvider, (_, __) {});

    await container.read(mapDataProvider.notifier).load();
    expect(container.read(mapDataProvider).selectedStateId, 'lakeshire');

    await container
        .read(settingsStoreProvider)
        .saveRegion(stateId: 'eastmarch');
    await container.read(savedRegionProvider.notifier).reload();
    await pumpEventQueue();

    final state = container.read(mapDataProvider);
    expect(state.selectedStateId, 'eastmarch');
    expect(state.title, 'Eastmarch');
    expect(state.fitBounds?.southWest.latitude, 44);
  });
}

class _TwoStatesGeoRepository extends GeoRepository {
  _TwoStatesGeoRepository()
    : super(ApiClient(dio: Dio(BaseOptions(baseUrl: 'http://test'))));

  @override
  Future<RegionCatalog> states({bool forceRefresh = false}) async {
    return RegionCatalog(
      version: '1',
      items: [
        _stateRegion(),
        AdminRegion(
          id: 'eastmarch',
          name: 'Eastmarch',
          type: 'STATE',
          geometry: GeoJsonPolygonGeometry.tryParse(const {
            'type': 'Polygon',
            'coordinates': [
              [
                [-22.0, 44.0],
                [-21.0, 44.0],
                [-21.0, 45.0],
                [-22.0, 45.0],
                [-22.0, 44.0],
              ],
            ],
          }),
        ),
      ],
    );
  }

  @override
  Future<RegionCatalog> communities(
    String stateId, {
    bool forceRefresh = false,
  }) async {
    return const RegionCatalog(version: '1', items: []);
  }
}

MapDataController _controller({
  LoadRegionCatalog? loadStates,
  LoadCommunityCatalog? loadCommunities,
  SavedRegion saved = const SavedRegion(),
  Future<void> Function(Duration duration)? delay,
}) {
  return MapDataController(
    loadStates:
        loadStates ??
        ({required bool forceRefresh}) async {
          return _states();
        },
    loadCommunities:
        loadCommunities ??
        (stateId, {required bool forceRefresh}) async {
          return const RegionCatalog(version: '1', items: []);
        },
    readSavedRegion: () async => saved,
    delay: delay ?? (_) async {},
  );
}

RegionCatalog _states() {
  return RegionCatalog(version: '1', items: [_stateRegion()]);
}

AdminRegion _stateRegion() {
  return AdminRegion(
    id: 'lakeshire',
    name: 'Lakeshire',
    type: 'STATE',
    geometry: _square(),
  );
}

AdminRegion _community() {
  return AdminRegion(
    id: 'lakeshire-harbour-community',
    name: 'Lakeshire Harbour',
    type: 'COMMUNITY',
    parentId: 'lakeshire',
    geometry: _square(),
  );
}

GeoJsonPolygonGeometry _square() {
  return GeoJsonPolygonGeometry.tryParse(const {
    'type': 'Polygon',
    'coordinates': [
      [
        [-25.0, 46.0],
        [-24.0, 46.0],
        [-24.0, 47.0],
        [-25.0, 47.0],
        [-25.0, 46.0],
      ],
    ],
  })!;
}

class _StubGeoRepository extends GeoRepository {
  _StubGeoRepository()
    : super(ApiClient(dio: Dio(BaseOptions(baseUrl: 'http://test'))));

  int stateCalls = 0;
  int communityCalls = 0;
  bool? lastStateForce;

  @override
  Future<RegionCatalog> states({bool forceRefresh = false}) async {
    stateCalls++;
    lastStateForce = forceRefresh;
    return _states();
  }

  @override
  Future<RegionCatalog> communities(
    String stateId, {
    bool forceRefresh = false,
  }) async {
    communityCalls++;
    expect(stateId, 'lakeshire');
    return RegionCatalog(version: '1', items: [_community()]);
  }
}
