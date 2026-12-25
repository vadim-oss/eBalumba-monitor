import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/settings/application/settings_coordinator.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final settingsCoordinatorProvider = Provider<SettingsCoordinator>((ref) {
  return SettingsCoordinator(
    readRegion: () => ref.read(settingsStoreProvider).readRegion(),
    readInstallationId: () =>
        ref.read(settingsStoreProvider).readInstallationId(),
    saveInstallationId: (id) =>
        ref.read(settingsStoreProvider).saveInstallationId(id),
    saveRegion: ({communityId, stateId, locationMode, clearCommunity = false}) {
      return ref
          .read(settingsStoreProvider)
          .saveRegion(
            communityId: communityId,
            stateId: stateId,
            locationMode: locationMode,
            clearCommunity: clearCommunity,
          );
    },
    loadStates: ({required bool forceRefresh}) {
      return ref.read(geoRepositoryProvider).states(forceRefresh: forceRefresh);
    },
    loadCommunities: (stateId, {required bool forceRefresh}) {
      return ref
          .read(geoRepositoryProvider)
          .communities(stateId, forceRefresh: forceRefresh);
    },
    saveInstallationLocation:
        ({
          installationId,
          communityId,
          required String stateId,
          required LocationMode locationMode,
        }) {
          return ref
              .read(installationRepositoryProvider)
              .saveLocation(
                installationId: installationId,
                communityId: communityId,
                stateId: stateId,
                locationMode: locationMode,
              );
        },
    loadCatalog: () => readThreatTypeCatalog(ref),
    loadPreferences: (installationId) {
      return ref.read(preferencesRepositoryProvider).get(installationId);
    },
    savePreferences: (installationId, preferences) {
      return ref
          .read(preferencesRepositoryProvider)
          .save(installationId, preferences);
    },
    readKnownPreferences: () async {
      final known = ref.read(notificationPreferencesProvider);
      return known == NotificationPreferences.empty ? null : known;
    },
  );
});

final settingsSummaryProvider = FutureProvider<SettingsSummary>((ref) {
  return ref.watch(settingsCoordinatorProvider).loadSummary();
});
