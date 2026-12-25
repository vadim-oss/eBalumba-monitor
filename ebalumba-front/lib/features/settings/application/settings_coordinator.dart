import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/installation/data/installation_repository.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';

/// The hazard-type catalogue and the notification preferences arranged for
/// it.
typedef NotificationSettings = ({
  List<ThreatTypeConfig> catalog,
  NotificationPreferences preferences,
});

class SettingsCoordinator {
  SettingsCoordinator({
    required this.readRegion,
    required this.readInstallationId,
    required this.saveInstallationId,
    required this.saveRegion,
    required this.loadStates,
    required this.loadCommunities,
    required this.saveInstallationLocation,
    required this.loadCatalog,
    required this.loadPreferences,
    required this.savePreferences,
    this.readKnownPreferences,
  });

  final Future<SavedRegion> Function() readRegion;
  final Future<String?> Function() readInstallationId;
  final Future<void> Function(String id) saveInstallationId;
  final Future<void> Function({
    String? communityId,
    String? stateId,
    String? locationMode,
    bool clearCommunity,
  })
  saveRegion;
  final Future<RegionCatalog> Function({required bool forceRefresh}) loadStates;
  final Future<RegionCatalog> Function(
    String stateId, {
    required bool forceRefresh,
  })
  loadCommunities;
  final Future<String> Function({
    String? installationId,
    String? communityId,
    required String stateId,
    required LocationMode locationMode,
  })
  saveInstallationLocation;
  final Future<List<ThreatTypeConfig>> Function() loadCatalog;
  final Future<NotificationPreferences> Function(String installationId)
  loadPreferences;
  final Future<void> Function(
    String installationId,
    NotificationPreferences preferences,
  )
  savePreferences;

  /// The preferences this process last loaded from the server; null when it
  /// has none (the travel engine). Sent again when the installation had to
  /// be created anew.
  final Future<NotificationPreferences?> Function()? readKnownPreferences;

  Future<SettingsSummary> loadSummary() async {
    final saved = await readRegion();
    final states = await loadStates(forceRefresh: false);
    final state = findRegionById(states.items, saved.stateId);
    AdminRegion? community;
    if (state != null && saved.communityId != null) {
      final communities = await loadCommunities(state.id, forceRefresh: false);
      community = findRegionById(communities.items, saved.communityId);
    }
    return SettingsSummary(
      stateName: state?.displayName,
      communityName: community?.displayName,
      locationMode: saved.locationMode,
    );
  }

  /// The installation's notification preferences as the server returns them
  /// (every entry, defaults included), arranged by [preferencesForCatalog].
  /// Without an installation there is nothing stored yet: every lookup then
  /// falls back to a shown, silent entry.
  Future<NotificationPreferences> loadNotificationPreferences() async {
    return (await loadNotificationSettings()).preferences;
  }

  /// The hazard-type catalogue together with the preferences arranged for
  /// it (see [loadNotificationPreferences]).
  Future<NotificationSettings> loadNotificationSettings() async {
    final catalog = await loadCatalog();
    final installationId = await readInstallationId();
    final stored = installationId == null
        ? NotificationPreferences.empty
        : await _withKnownInstallation(installationId, loadPreferences);
    return (
      catalog: catalog,
      preferences: preferencesForCatalog(catalog, stored),
    );
  }

  /// Saves the notification preferences alone (`PUT /preferences`); the
  /// location stays as travel mode or the region screen last wrote it. Only
  /// an installation that does not exist yet is created, with the saved
  /// region.
  Future<void> saveNotificationPreferences(
    NotificationPreferences preferences,
  ) async {
    final installationId = await readInstallationId();
    if (installationId != null) {
      await _withKnownInstallation(
        installationId,
        (id) => savePreferences(id, preferences),
        restoreKnownPreferences: false,
      );
      return;
    }
    final saved = await readRegion();
    final stateId = saved.stateId;
    if (stateId == null) {
      throw const SettingsActionException(SettingsFailure.stateRequired);
    }
    await persist(
      LocationPersistRequest(
        stateId: stateId,
        communityId: saved.communityId,
        locationMode: saved.locationMode,
        preferences: preferences,
        replacePreferences: true,
      ),
    );
  }

  Future<SavedRegion> loadSavedRegion() => readRegion();

  /// Runs [action] for the stored [installationId]. When the server does not
  /// know that installation (see [isUnknownInstallation]), a new one is
  /// created with the saved region and stored, and [action] runs once more
  /// for it. With [restoreKnownPreferences] the new installation first gets
  /// the preferences known to this process. Without a saved state no
  /// installation can be created and the error is rethrown.
  Future<T> _withKnownInstallation<T>(
    String installationId,
    Future<T> Function(String installationId) action, {
    bool restoreKnownPreferences = true,
  }) async {
    try {
      return await action(installationId);
    } catch (error) {
      if (!isUnknownInstallation(error)) {
        rethrow;
      }
      final region = await readRegion();
      final stateId = region.stateId;
      if (stateId == null) {
        rethrow;
      }
      final createdId = await saveInstallationLocation(
        communityId: region.communityId,
        stateId: stateId,
        locationMode: region.locationMode,
      );
      await saveInstallationId(createdId);
      if (restoreKnownPreferences) {
        final known = await readKnownPreferences?.call();
        if (known != null) {
          await savePreferences(createdId, known);
        }
      }
      return action(createdId);
    }
  }

  /// Writes the full location tuple: first to the server, then, once the
  /// server accepted it, to the device, so both hold the same region.
  ///
  /// A new installation gets its default notification preferences from the
  /// server (`POST /installations`). When the server did not know the
  /// stored installation and a new one was created, the preferences known
  /// to this process are sent to it again.
  Future<void> persist(LocationPersistRequest request) async {
    final preferences = request.preferences;
    if (request.replacePreferences && preferences == null) {
      throw const SettingsActionException(SettingsFailure.saveFailed);
    }
    final installationId = await readInstallationId();
    final savedId = await saveInstallationLocation(
      installationId: installationId,
      communityId: request.communityId,
      stateId: request.stateId,
      locationMode: request.locationMode,
    );
    await saveInstallationId(savedId);
    await saveRegion(
      communityId: request.communityId,
      stateId: request.stateId,
      locationMode: locationModeApiName(request.locationMode),
      clearCommunity: request.communityId == null,
    );
    if (preferences != null && request.replacePreferences) {
      await savePreferences(savedId, preferences);
      return;
    }
    final recreated = installationId != null && savedId != installationId;
    if (recreated) {
      final known = await readKnownPreferences?.call();
      if (known != null) {
        await savePreferences(savedId, known);
      }
    }
  }
}
