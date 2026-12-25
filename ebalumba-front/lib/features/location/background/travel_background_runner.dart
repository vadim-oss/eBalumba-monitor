import 'dart:ui';

import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/application/travel_region_updater.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Channel between `TravelLocationService.kt` and its own Flutter engine.
const travelBackgroundChannel = MethodChannel(
  'com.ebalumba/travel_location_background',
);

/// Body of the `travelLocationMain` entry point. Runs in the foreground
/// service's engine, also when the app window is closed. The provider
/// container lives until the Stop action was handled; the service then
/// destroys the engine.
Future<void> runTravelLocationBackground() async {
  WidgetsFlutterBinding.ensureInitialized();
  DartPluginRegistrant.ensureInitialized();
  await initializeEventTimeFormatting();
  final container = ProviderContainer();
  final updater = createTravelRegionUpdater(container);
  final l10n = container.read(appLocalizationsProvider);
  travelBackgroundChannel.setMethodCallHandler((call) async {
    switch (call.method) {
      case 'fix':
        try {
          final args = Map<String, dynamic>.from(call.arguments as Map);
          final outcome = await updater.onFix(
            latitude: (args['latitude'] as num).toDouble(),
            longitude: (args['longitude'] as num).toDouble(),
            accuracyMeters: (args['accuracy'] as num).toDouble(),
            precise: args['precise'] == true,
          );
          final territory = outcome.territory;
          return {
            'label': territory == null
                ? null
                : travelNotificationLabel(l10n, territory, DateTime.now()),
            'published': outcome.published,
          };
        } catch (error) {
          // Never log the call arguments: they carry the coordinate.
          logAppError('travel', 'fix failed: ${error.runtimeType}');
          return null;
        }
      case 'stopRequested':
        try {
          await updater.stopByUser();
        } catch (error) {
          logAppError('travel', 'stop failed: ${error.runtimeType}');
        }
        travelBackgroundChannel.setMethodCallHandler(null);
        container.dispose();
        return null;
      default:
        // Answered as "not implemented" on the native side.
        throw MissingPluginException(call.method);
    }
  });
  await travelBackgroundChannel.invokeMethod<void>('ready');
}

TravelRegionUpdater createTravelRegionUpdater(ProviderContainer container) {
  final coordinator = container.read(settingsCoordinatorProvider);
  Future<void> save(String stateId, String? communityId, LocationMode mode) {
    return coordinator.persist(
      LocationPersistRequest(
        stateId: stateId,
        communityId: communityId,
        locationMode: mode,
      ),
    );
  }

  return TravelRegionUpdater(
    loadStates: () async =>
        (await container.read(geoRepositoryProvider).states()).items,
    loadCommunities: (stateId) async =>
        (await container.read(geoRepositoryProvider).communities(stateId))
            .items,
    readSaved: () async {
      final region = await coordinator.loadSavedRegion();
      return TravelRegionIds(
        stateId: region.stateId,
        communityId: region.communityId,
      );
    },
    publishFollow: (stateId, communityId) =>
        save(stateId, communityId, LocationMode.followLocation),
    saveManual: (stateId, communityId) =>
        save(stateId, communityId, LocationMode.manual),
    saveLastUpdate: (at) =>
        container.read(settingsStoreProvider).saveTravelLastUpdate(at),
  );
}
