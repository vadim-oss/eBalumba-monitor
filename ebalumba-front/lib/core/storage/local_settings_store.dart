import 'package:ebalumba_front/core/storage/map_layout_preference.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:shared_preferences/shared_preferences.dart';

class LocalSettingsStore {
  static const _installationId = 'installation_id';
  static const _currentCommunityId = 'current_community_id';
  static const _stateId = 'state_id';
  static const _locationMode = 'location_mode';
  static const _mapHeightFraction = 'map_height_fraction';
  static const _mapCollapsed = 'map_collapsed';
  static const _travelLastUpdate = 'travel_last_update_at';
  static const _hazardNotifications = 'hazard_notifications_enabled';

  Future<String?> readInstallationId() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_installationId);
  }

  Future<void> saveInstallationId(String id) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_installationId, id);
  }

  /// Stores the parts of the saved region that are given; with
  /// [clearCommunity] the whole state is selected.
  Future<void> saveRegion({
    String? communityId,
    String? stateId,
    String? locationMode,
    bool clearCommunity = false,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    if (clearCommunity) {
      await prefs.remove(_currentCommunityId);
    } else {
      if (communityId != null) {
        await prefs.setString(_currentCommunityId, communityId);
      }
    }
    if (stateId != null) {
      await prefs.setString(_stateId, stateId);
    }
    if (locationMode != null) {
      await prefs.setString(_locationMode, locationMode);
    }
  }

  Future<SavedRegion> readRegion() async {
    final prefs = await SharedPreferences.getInstance();
    // Travel mode writes the region from a background engine (another
    // isolate); drop this isolate's cached values first.
    await prefs.reload();
    return SavedRegion(
      stateId: prefs.getString(_stateId),
      communityId: prefs.getString(_currentCommunityId),
      locationMode: locationModeFromString(prefs.getString(_locationMode)),
    );
  }

  /// Time of the last travel-mode location fix. Only the time is kept,
  /// never the coordinate.
  Future<DateTime?> readTravelLastUpdate() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    final raw = prefs.get(_travelLastUpdate);
    if (raw is! int || raw <= 0) {
      return null;
    }
    return DateTime.fromMillisecondsSinceEpoch(raw);
  }

  Future<void> saveTravelLastUpdate(DateTime at) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_travelLastUpdate, at.millisecondsSinceEpoch);
  }

  /// Device switch for system notifications about hazards; on by default.
  Future<bool> readHazardNotificationsEnabled() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.get(_hazardNotifications);
    return raw is bool ? raw : true;
  }

  Future<void> saveHazardNotificationsEnabled(bool enabled) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_hazardNotifications, enabled);
  }

  Future<MapLayoutPreference> readMapLayout() async {
    final prefs = await SharedPreferences.getInstance();
    return MapLayoutPreference(
      heightFraction:
          parseMapHeightFraction(prefs.get(_mapHeightFraction)) ??
          MapLayoutPreference.defaultHeightFraction,
      collapsed: parseMapCollapsed(prefs.get(_mapCollapsed)) ?? false,
    );
  }

  Future<void> saveMapLayout(MapLayoutPreference preference) async {
    validateMapHeightFraction(preference.heightFraction);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setDouble(_mapHeightFraction, preference.heightFraction);
    await prefs.setBool(_mapCollapsed, preference.collapsed);
  }
}
