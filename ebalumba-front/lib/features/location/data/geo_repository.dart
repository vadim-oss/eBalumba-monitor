import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/features/location/data/region_geometry_cache.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';

/// Region catalogues (states, communities) with their geometry. The region is
/// resolved on the device from this geometry; no coordinate leaves the app.
class GeoRepository {
  GeoRepository(this._api, {RegionGeometryCache? cache})
    : _cache = cache ?? RegionGeometryCache();

  final ApiClient _api;
  final RegionGeometryCache _cache;

  Future<RegionCatalog> states({bool forceRefresh = false}) {
    return _loadCatalog(
      cacheRead: _cache.readStates,
      cacheWrite: _cache.writeStates,
      fetch: (includeGeometry) => _fetchCatalog('/regions', {
        'type': regionTypeState,
        'includeGeometry': includeGeometry,
      }),
      forceRefresh: forceRefresh,
    );
  }

  Future<RegionCatalog> communities(
    String stateId, {
    bool forceRefresh = false,
  }) {
    return _loadCatalog(
      cacheRead: () => _cache.readCommunities(stateId),
      cacheWrite: (catalog) => _cache.writeCommunities(stateId, catalog),
      fetch: (includeGeometry) => _fetchCatalog('/regions/$stateId/children', {
        'type': regionTypeCommunity,
        'includeGeometry': includeGeometry,
      }),
      forceRefresh: forceRefresh,
    );
  }

  Future<RegionCatalog> _loadCatalog({
    required Future<RegionCatalog?> Function() cacheRead,
    required Future<void> Function(RegionCatalog catalog) cacheWrite,
    required Future<RegionCatalog> Function(bool includeGeometry) fetch,
    required bool forceRefresh,
  }) async {
    final cached = forceRefresh ? null : await cacheRead();
    if (cached != null && cached.items.any((item) => item.geometry != null)) {
      try {
        final remote = await fetch(false);
        if (remote.version.isNotEmpty && remote.version == cached.version) {
          return cached;
        }
      } catch (error, stack) {
        logAppError('geo_version_check', error, stack);
        return cached;
      }
    }

    try {
      final fresh = await fetch(true);
      if (fresh.items.isNotEmpty) {
        await cacheWrite(fresh);
      }
      return fresh;
    } catch (error, stack) {
      if (cached != null && cached.items.any((item) => item.geometry != null)) {
        logAppError('geo_fetch', error, stack);
        return cached;
      }
      rethrow;
    }
  }

  Future<RegionCatalog> _fetchCatalog(
    String path,
    Map<String, dynamic> query,
  ) async {
    final response = await _api.get<Map<String, dynamic>>(path, query: query);
    return RegionCatalog.fromJson(response.data ?? {});
  }
}
