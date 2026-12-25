import 'dart:async';

import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/core/network/sse_client.dart';
import 'package:ebalumba_front/core/notifications/alert_sound_service.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:ebalumba_front/core/speech/threat_speech_service.dart';
import 'package:ebalumba_front/core/storage/local_settings_store.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/installation/data/installation_repository.dart';
import 'package:ebalumba_front/features/location/data/geo_repository.dart';
import 'package:ebalumba_front/features/location/data/region_geometry_cache.dart';
import 'package:ebalumba_front/features/map/application/map_data_controller.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/map/data/country_outline_loader.dart';
import 'package:ebalumba_front/features/settings/application/hazard_notification_setting.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/data/live_updates_controller.dart';
import 'package:ebalumba_front/features/threats/data/threat_repository.dart';
import 'package:ebalumba_front/features/threats/domain/hazard_annunciator.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/info_event_annunciator.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_annunciator.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_state.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final apiClientProvider = Provider<ApiClient>((ref) => ApiClient());

final settingsStoreProvider = Provider<LocalSettingsStore>(
  (ref) => LocalSettingsStore(),
);

final regionGeometryCacheProvider = Provider<RegionGeometryCache>(
  (ref) => RegionGeometryCache(),
);

final threatRepositoryProvider = Provider<ThreatRepository>(
  (ref) => ThreatRepository(ref.watch(apiClientProvider)),
);

final installationRepositoryProvider = Provider<InstallationRepository>(
  (ref) => InstallationRepository(ref.watch(apiClientProvider)),
);

final geoRepositoryProvider = Provider<GeoRepository>(
  (ref) => GeoRepository(
    ref.watch(apiClientProvider),
    cache: ref.watch(regionGeometryCacheProvider),
  ),
);

final preferencesRepositoryProvider = Provider<PreferencesRepository>(
  (ref) => PreferencesRepository(ref.watch(apiClientProvider)),
);

final sseClientProvider = Provider<SseClient>((ref) {
  final client = SseClient();
  ref.onDispose(client.close);
  return client;
});

final officialAlertsProvider =
    NotifierProvider<OfficialAlertsNotifier, OfficialAlertState>(
      OfficialAlertsNotifier.new,
    );

class OfficialAlertsNotifier extends Notifier<OfficialAlertState> {
  @override
  OfficialAlertState build() => OfficialAlertState.empty;

  Future<void> resync() async {
    try {
      final snapshot = await ref
          .read(threatRepositoryProvider)
          .officialAlertsSnapshot();
      state = state.withSnapshot(snapshot);
    } catch (error, stack) {
      logAppError('official_alerts_resync', error, stack);
    }
  }

  void applyUpdate(Map<String, dynamic> data) {
    state = state.applyUpdate(data);
  }
}

/// Rebuilt whenever the saved region changes. Includes the events of the
/// coverage group: a state and the states it covers or is covered by show
/// each other's threats.
final currentThreatsProvider = FutureProvider<List<ThreatEvent>>((ref) async {
  final region = await ref.watch(savedRegionProvider.future);
  return ref
      .watch(threatRepositoryProvider)
      .current(
        communityId: region.communityId,
        stateId: region.stateId,
        includeCoverageGroup: true,
      );
});

/// Rebuilt whenever the saved region changes.
final currentInfoProvider = FutureProvider<List<InfoEvent>>((ref) async {
  final region = await ref.watch(savedRegionProvider.future);
  return ref
      .watch(threatRepositoryProvider)
      .currentInfo(communityId: region.communityId, stateId: region.stateId);
});

final notificationPreferencesProvider =
    NotifierProvider<NotificationPreferencesNotifier, NotificationPreferences>(
      NotificationPreferencesNotifier.new,
    );

class NotificationPreferencesNotifier
    extends Notifier<NotificationPreferences> {
  @override
  NotificationPreferences build() => NotificationPreferences.empty;

  /// Loads the preferences from the server; a failure keeps the preferences
  /// held so far, sets [notificationPreferencesLoadFailedProvider] and is
  /// rethrown.
  Future<void> reload() async {
    final failed = ref.read(notificationPreferencesLoadFailedProvider.notifier);
    try {
      state = await ref
          .read(settingsCoordinatorProvider)
          .loadNotificationPreferences();
    } catch (_) {
      failed.state = true;
      rethrow;
    }
    failed.state = false;
  }
}

/// Whether the last load of the notification preferences failed. Until a
/// load succeeds every hazard is shown and nothing is announced; the home
/// screen says so, and live updates load the preferences again on their
/// next resync.
final notificationPreferencesLoadFailedProvider = StateProvider<bool>(
  (ref) => false,
);

List<ThreatEvent> visibleThreatEvents(
  List<ThreatEvent> events,
  NotificationPreferences preferences,
) {
  return [
    for (final event in events)
      if (preferences.displayEnabledFor(event.threatType)) event,
  ];
}

List<InfoEvent> visibleInfoEvents(
  List<InfoEvent> events,
  NotificationPreferences preferences,
) {
  if (!preferences.signalFor(SignalKind.info).displayEnabled) {
    return const [];
  }
  return [
    for (final event in events)
      if (event.status == InfoEventStatus.active) event,
  ];
}

/// The hazard-type catalogue (`GET /catalog/threat-types`): display and
/// speech names used for information items and the notification settings.
/// Read it through [readThreatTypeCatalog], which requests it again after a
/// failed load.
final threatTypeCatalogProvider = FutureProvider<List<ThreatTypeConfig>>(
  (ref) => ref.watch(threatRepositoryProvider).catalog(),
);

/// The hazard-type catalogue; a failed earlier load is discarded and the
/// catalogue requested again.
Future<List<ThreatTypeConfig>> readThreatTypeCatalog(Ref ref) {
  final current = ref.read(threatTypeCatalogProvider);
  if (current.hasError && !current.isLoading) {
    ref.invalidate(threatTypeCatalogProvider);
  }
  return ref.read(threatTypeCatalogProvider.future);
}

/// The one speech engine of the app: every annunciator speaks through it, so
/// announcements are queued instead of talking over each other. Created on
/// first use: most updates announce nothing.
final threatSpeechServiceProvider = Provider<ThreatSpeechService>(
  (ref) => ThreatSpeechService(l10n: ref.watch(appLocalizationsProvider)),
);

final alertSoundServiceProvider = Provider<AlertSoundService>(
  (ref) => AlertSoundService(),
);

Future<void> _speakThroughSharedService(Ref ref, String label, String region) {
  return ref
      .read(threatSpeechServiceProvider)
      .speak(threatLabel: label, regionName: region);
}

final infoEventAnnunciatorProvider = Provider<InfoEventAnnunciator>((ref) {
  final l10n = ref.watch(appLocalizationsProvider);
  return InfoEventAnnunciator(
    l10n: l10n,
    threatTypeLabel: (type) => threatTypeSpeechLabel(
      ref.read(threatTypeCatalogProvider).valueOrNull ?? const [],
      type,
      fallback: l10n.threatTypeUnknown,
    ),
    speak: (label, region) => _speakThroughSharedService(ref, label, region),
  );
});

final officialAlertAnnunciatorProvider = Provider<OfficialAlertAnnunciator>(
  (ref) => OfficialAlertAnnunciator(
    l10n: ref.watch(appLocalizationsProvider),
    speak: (label, region) => _speakThroughSharedService(ref, label, region),
    playSound: () => ref.read(alertSoundServiceProvider).play(),
  ),
);

final localNotificationServiceProvider = Provider<LocalNotificationService>(
  (ref) => LocalNotificationService(
    l10n: ref.watch(appLocalizationsProvider),
    wanted: () async =>
        (await ref.read(hazardNotificationSettingProvider.future)).enabled,
  ),
);

final hazardAnnunciatorProvider = Provider<HazardAnnunciator>((ref) {
  return HazardAnnunciator(
    notifier: ref.watch(localNotificationServiceProvider),
    speak: (label, region) => _speakThroughSharedService(ref, label, region),
    playSound: () => ref.read(alertSoundServiceProvider).play(),
  );
});

final mapDataProvider = NotifierProvider<MapDataNotifier, MapDataState>(
  MapDataNotifier.new,
);

class MapDataNotifier extends Notifier<MapDataState> {
  /// The controller of the latest [build].
  MapDataController? _controller;

  @override
  MapDataState build() {
    final controller = MapDataController(
      loadStates: ({required bool forceRefresh}) {
        return ref
            .read(geoRepositoryProvider)
            .states(forceRefresh: forceRefresh);
      },
      loadCommunities: (stateId, {required bool forceRefresh}) {
        return ref
            .read(geoRepositoryProvider)
            .communities(stateId, forceRefresh: forceRefresh);
      },
      readSavedRegion: () async {
        // Inside a savedRegionProvider notification `.future` still holds the
        // previous value; the current state already has the new one.
        return ref.read(savedRegionProvider).valueOrNull ??
            await ref.read(savedRegionProvider.future);
      },
    );
    controller.onState = (next) => state = next;
    _controller = controller;
    ref.onDispose(controller.dispose);
    // A saved region change re-selects the map territory from the cached,
    // version-checked catalogues. The first value is the initial load, which
    // HomePage starts itself.
    ref.listen<AsyncValue<SavedRegion>>(savedRegionProvider, (previous, next) {
      final before = previous?.valueOrNull;
      final after = next.valueOrNull;
      if (before == null || after == null || before == after) {
        return;
      }
      unawaited(controller.reload());
    });
    return controller.state;
  }

  Future<void> load() => _controller?.load() ?? Future<void>.value();

  Future<void> refresh() => _controller?.refresh() ?? Future<void>.value();
}

final countryOutlineLoaderProvider = Provider<CountryOutlineLoader>(
  (ref) => CountryOutlineLoader(),
);

/// Bundled country outline; null when the asset cannot be read, in which case
/// the map shows the regions alone.
final countryOutlineProvider = FutureProvider<GeoJsonPolygonGeometry?>((
  ref,
) async {
  try {
    return await ref.watch(countryOutlineLoaderProvider).load();
  } catch (error, stack) {
    logAppError('country_outline', error, stack);
    return null;
  }
});

/// Starts SSE while watched (home screen). Each (re)connect opens the stream
/// first and then reloads the HTTP snapshots; live events that arrive in the
/// meantime are applied after them. Map geometry refresh starts
/// in parallel and is not awaited; an open stream alone does not make the
/// map ready.
final liveUpdatesProvider = Provider<LiveUpdatesController>((ref) {
  final controller = LiveUpdatesController(
    sse: ref.watch(sseClientProvider),
    resyncOfficial: () => ref.read(officialAlertsProvider.notifier).resync(),
    applyOfficial: (data) =>
        ref.read(officialAlertsProvider.notifier).applyUpdate(data),
    resyncThreats: () {
      ref.invalidate(currentThreatsProvider);
      return ref.read(currentThreatsProvider.future);
    },
    primeThreats: (events) =>
        unawaited(ref.read(hazardAnnunciatorProvider).prime(events)),
    announceThreat: (eventId, events) {
      unawaited(
        ref
            .read(hazardAnnunciatorProvider)
            .onLiveUpdate(
              eventId,
              events,
              ref.read(notificationPreferencesProvider),
            ),
      );
    },
    resyncInfo: () async {
      ref.invalidate(currentInfoProvider);
      return ref.read(currentInfoProvider.future);
    },
    primeInfo: (events) => ref.read(infoEventAnnunciatorProvider).prime(events),
    reloadFailedLoads: () async {
      // Preferences are built from the catalogue: after a failed catalogue
      // or preference load they are loaded again, which requests the
      // catalogue again too.
      if (ref.read(threatTypeCatalogProvider).hasError ||
          ref.read(notificationPreferencesLoadFailedProvider)) {
        await ref.read(notificationPreferencesProvider.notifier).reload();
      }
    },
    resyncMap: () => ref.read(mapDataProvider.notifier).load(),
    reloadSavedRegion: () => ref.read(savedRegionProvider.notifier).reload(),
    relevantStateIds: () => coverageGroupStateIds(
      ref.read(savedRegionProvider).valueOrNull?.stateId,
      ref.read(mapDataProvider).states,
    ),
    announceInfo: (event) {
      unawaited(
        ref
            .read(infoEventAnnunciatorProvider)
            .onLiveEvent(event, ref.read(notificationPreferencesProvider)),
      );
    },
  );
  // A newly saved region (Settings, or travel mode while the app is open)
  // brings hazards that already exist there: they are taken as known.
  ref.listen<AsyncValue<SavedRegion>>(savedRegionProvider, (previous, next) {
    final before = previous?.valueOrNull;
    final after = next.valueOrNull;
    if (before == null ||
        after == null ||
        (before.stateId == after.stateId &&
            before.communityId == after.communityId)) {
      return;
    }
    // Inside the notification `savedRegionProvider.future` still holds the
    // previous region; the snapshots are loaded once it has the new one.
    unawaited(Future<void>(controller.primeRegionSnapshots));
  });
  controller.start();
  ref.onDispose(controller.dispose);
  return controller;
});
