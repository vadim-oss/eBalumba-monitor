import 'dart:convert';
import 'dart:io';

import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:path_provider/path_provider.dart';

class RegionGeometryCache {
  Future<RegionCatalog?> readStates() => _read(_statesFile);

  Future<void> writeStates(RegionCatalog catalog) =>
      _write(_statesFile, catalog);

  Future<RegionCatalog?> readCommunities(String stateId) =>
      _read(() => _communitiesFile(stateId));

  Future<void> writeCommunities(String stateId, RegionCatalog catalog) =>
      _write(() => _communitiesFile(stateId), catalog);

  Future<File> _statesFile() async {
    final dir = await _cacheDir();
    return File('${dir.path}/states.json');
  }

  Future<File> _communitiesFile(String stateId) async {
    final dir = await _cacheDir();
    return File('${dir.path}/communities_$stateId.json');
  }

  Future<Directory> _cacheDir() async {
    final root = await getApplicationSupportDirectory();
    final dir = Directory('${root.path}/region_geometry');
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    return dir;
  }

  Future<RegionCatalog?> _read(Future<File> Function() fileFn) async {
    try {
      final file = await fileFn();
      if (!await file.exists()) {
        return null;
      }
      final parsed = jsonDecode(await file.readAsString());
      if (parsed is! Map) {
        return null;
      }
      return RegionCatalog.fromJson(Map<String, dynamic>.from(parsed));
    } catch (error, stack) {
      logAppError('region_cache_read', error, stack);
      return null;
    }
  }

  Future<void> _write(
    Future<File> Function() fileFn,
    RegionCatalog catalog,
  ) async {
    try {
      final file = await fileFn();
      await file.writeAsString(jsonEncode(catalog.toJson()));
    } catch (error, stack) {
      logAppError('region_cache_write', error, stack);
    }
  }
}
