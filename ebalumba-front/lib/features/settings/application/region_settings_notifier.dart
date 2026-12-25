import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/location/application/location_providers.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_controller.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Lives only while the region screen is open, so every opening starts from
/// the saved values instead of a draft left by a previous visit.
final regionSettingsProvider =
    AutoDisposeNotifierProvider<RegionSettingsNotifier, RegionSettingsState>(
      RegionSettingsNotifier.new,
    );

/// Binds [RegionSettingsController] to Riverpod; the logic lives in the controller.
class RegionSettingsNotifier extends AutoDisposeNotifier<RegionSettingsState> {
  late RegionSettingsController _controller;

  @override
  RegionSettingsState build() {
    final coordinator = ref.read(settingsCoordinatorProvider);
    final controller = RegionSettingsController(
      loadSavedRegion: coordinator.loadSavedRegion,
      loadStates: coordinator.loadStates,
      loadCommunities: coordinator.loadCommunities,
      persist: coordinator.persist,
      locator: ref.read(regionLocatorProvider),
      travel: ref.read(travelServiceControlProvider),
      deviceSettings: ref.read(deviceSettingsProvider),
      resolver: ref.read(localTerritoryResolverProvider),
      l10n: ref.read(appLocalizationsProvider),
      readTravelLastUpdate: () =>
          ref.read(settingsStoreProvider).readTravelLastUpdate(),
    );
    controller.onState = (next) => state = next;
    ref.onDispose(controller.dispose);
    _controller = controller;
    return controller.state;
  }

  Future<void> load() => _controller.load();

  Future<void> selectState(String stateId) => _controller.selectState(stateId);

  void selectCommunity(String? communityId) =>
      _controller.selectCommunity(communityId);

  void clearState() => _controller.clearState();

  Future<void> detectCurrentRegion() => _controller.detectCurrentRegion();

  Future<void> setFollowEnabled(bool enabled) =>
      _controller.setFollowEnabled(enabled);

  Future<void> resumeTravel() => _controller.resumeTravel();

  Future<void> openBatterySettings() => _controller.openBatterySettings();

  Future<void> openAppSettings() => _controller.openAppSettings();

  /// Returns true only after a successful save; then dependent data
  /// (threats, info, home map) follows through [savedRegionProvider].
  Future<bool> save() async {
    final savedRegion = ref.read(savedRegionProvider.notifier);
    final saved = await _controller.save();
    if (saved) {
      await savedRegion.reload();
    }
    return saved;
  }
}
