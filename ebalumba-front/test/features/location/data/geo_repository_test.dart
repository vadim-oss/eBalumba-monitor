import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/features/location/data/geo_repository.dart';
import 'package:ebalumba_front/features/location/data/region_geometry_cache.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'without a cache the catalogue is fetched with geometry and stored',
    () async {
      final api = _RegionApi(version: '2');
      final cache = _MemoryCache();
      final repository = GeoRepository(api, cache: cache);

      final catalog = await repository.states();

      expect(api.geometryFlags, [true]);
      expect(catalog.version, '2');
      expect(catalog.items.single.geometry, isNotNull);
      expect(cache.states?.version, '2');
    },
  );

  test('a cached catalogue of the current version is used as it is', () async {
    final api = _RegionApi(version: '1');
    final cache = _MemoryCache()..states = _catalog('1', name: 'Cached');
    final repository = GeoRepository(api, cache: cache);

    final catalog = await repository.states();

    expect(api.geometryFlags, [false], reason: 'only the version is checked');
    expect(catalog.items.single.name, 'Cached');
  });

  test('a cached catalogue of an older version is replaced', () async {
    final api = _RegionApi(version: '2');
    final cache = _MemoryCache()..states = _catalog('1', name: 'Cached');
    final repository = GeoRepository(api, cache: cache);

    final catalog = await repository.states();

    expect(api.geometryFlags, [false, true]);
    expect(catalog.version, '2');
    expect(catalog.items.single.name, 'Remote');
    expect(cache.states?.version, '2');
  });

  test('offline, a cached catalogue with geometry is used', () async {
    final api = _RegionApi(version: '2', offline: true);
    final cache = _MemoryCache()..states = _catalog('1', name: 'Cached');
    final repository = GeoRepository(api, cache: cache);

    final catalog = await repository.states();

    expect(api.geometryFlags, [false]);
    expect(catalog.items.single.name, 'Cached');
  });

  test('a failed geometry fetch falls back to the cached catalogue', () async {
    final api = _RegionApi(version: '2', failGeometry: true);
    final cache = _MemoryCache()..states = _catalog('1', name: 'Cached');
    final repository = GeoRepository(api, cache: cache);

    final catalog = await repository.states();

    expect(api.geometryFlags, [false, true]);
    expect(catalog.items.single.name, 'Cached');
    expect(cache.states?.version, '1');
  });

  test('offline without a usable cache the error is raised', () async {
    final api = _RegionApi(version: '2', offline: true);
    final cache = _MemoryCache()
      ..states = _catalog('1', name: 'Cached', withGeometry: false);
    final repository = GeoRepository(api, cache: cache);

    await expectLater(repository.states(), throwsA(isA<DioException>()));
    expect(api.geometryFlags, [true], reason: 'no geometry, no version check');
  });

  test('a forced refresh skips the cache', () async {
    final api = _RegionApi(version: '1');
    final cache = _MemoryCache()..states = _catalog('1', name: 'Cached');
    final repository = GeoRepository(api, cache: cache);

    final catalog = await repository.states(forceRefresh: true);

    expect(api.geometryFlags, [true]);
    expect(catalog.items.single.name, 'Remote');
  });

  test('an empty remote catalogue is not stored', () async {
    final api = _RegionApi(version: '2', empty: true);
    final cache = _MemoryCache();
    final repository = GeoRepository(api, cache: cache);

    final catalog = await repository.states();

    expect(catalog.items, isEmpty);
    expect(cache.states, isNull);
  });

  test('communities are cached per state', () async {
    final api = _RegionApi(version: '1');
    final cache = _MemoryCache();
    final repository = GeoRepository(api, cache: cache);

    await repository.communities('state-a');

    expect(api.paths, ['/regions/state-a/children']);
    expect(cache.communities.keys, ['state-a']);
    expect(api.types, [regionTypeCommunity]);
  });
}

RegionCatalog _catalog(
  String version, {
  required String name,
  bool withGeometry = true,
}) {
  return RegionCatalog(
    version: version,
    items: [
      AdminRegion(
        id: 'state-a',
        name: name,
        type: regionTypeState,
        geometry: withGeometry ? _square : null,
      ),
    ],
  );
}

final _square = GeoJsonPolygonGeometry.tryParse(const {
  'type': 'Polygon',
  'coordinates': [
    [
      [10.0, 50.0],
      [11.0, 50.0],
      [11.0, 51.0],
      [10.0, 51.0],
      [10.0, 50.0],
    ],
  ],
});

/// Answers `GET /regions…` with one region of [version]; with geometry only
/// when `includeGeometry` is true.
class _RegionApi extends ApiClient {
  _RegionApi({
    required this.version,
    this.offline = false,
    this.failGeometry = false,
    this.empty = false,
  }) : super(dio: Dio(BaseOptions(baseUrl: 'http://test')));

  final String version;

  /// Every request fails.
  final bool offline;

  /// Requests with geometry fail.
  final bool failGeometry;

  /// The catalogue has no regions.
  final bool empty;

  /// `includeGeometry` of each request, in order.
  final geometryFlags = <bool>[];
  final paths = <String>[];
  final types = <Object?>[];

  @override
  Future<Response<T>> get<T>(String path, {Map<String, dynamic>? query}) async {
    final includeGeometry = query?['includeGeometry'] == true;
    geometryFlags.add(includeGeometry);
    paths.add(path);
    types.add(query?['type']);
    if (offline || (failGeometry && includeGeometry)) {
      throw DioException(
        requestOptions: RequestOptions(path: path),
        type: DioExceptionType.connectionError,
      );
    }
    final remote = RegionCatalog(
      version: version,
      items: [
        if (!empty)
          AdminRegion(
            id: 'state-a',
            name: 'Remote',
            type: regionTypeState,
            geometry: includeGeometry ? _square : null,
          ),
      ],
    );
    return Response<T>(
      requestOptions: RequestOptions(path: path),
      data: remote.toJson() as T,
      statusCode: 200,
    );
  }
}

class _MemoryCache extends RegionGeometryCache {
  RegionCatalog? states;
  final communities = <String, RegionCatalog>{};

  @override
  Future<RegionCatalog?> readStates() async => states;

  @override
  Future<void> writeStates(RegionCatalog catalog) async => states = catalog;

  @override
  Future<RegionCatalog?> readCommunities(String stateId) async =>
      communities[stateId];

  @override
  Future<void> writeCommunities(String stateId, RegionCatalog catalog) async =>
      communities[stateId] = catalog;
}
