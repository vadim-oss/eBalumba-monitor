import 'package:dio/dio.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/settings/application/notification_editor.dart';
import 'package:ebalumba_front/features/settings/application/settings_coordinator.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('territory save keeps the current location mode', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(
        stateId: 'lakeshire',
        communityId: 'city',
        locationMode: LocationMode.followLocation,
      ),
    );

    await harness.coordinator.persist(
      const LocationPersistRequest(
        stateId: 'lakeshire',
        locationMode: LocationMode.followLocation,
      ),
    );

    expect(harness.savedMode, 'FOLLOW_LOCATION');
    expect(harness.savedStateId, 'lakeshire');
    expect(harness.clearedCommunity, isTrue);
    expect(harness.preferenceSaves, 0);
  });

  test('first installation save leaves the defaults to the server', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(),
      installationId: null,
    );

    await harness.coordinator.persist(
      const LocationPersistRequest(
        stateId: 'lakeshire',
        locationMode: LocationMode.manual,
      ),
    );

    expect(harness.preferenceSaves, 0);
    expect(harness.savedStateId, 'lakeshire');
  });

  test('a failed location save leaves the device region alone', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(stateId: 'lakeshire'),
      failSave: true,
    );

    await expectLater(
      harness.coordinator.persist(
        const LocationPersistRequest(
          stateId: 'eastmarch',
          locationMode: LocationMode.manual,
        ),
      ),
      throwsException,
    );

    expect(harness.savedStateId, isNull);
    expect(harness.savedInstallationId, isNull);
  });

  test('the device region is saved before the preferences', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(stateId: 'lakeshire'),
      failPreferences: true,
    );

    await expectLater(
      harness.coordinator.persist(
        const LocationPersistRequest(
          stateId: 'eastmarch',
          locationMode: LocationMode.manual,
          preferences: NotificationPreferences.empty,
          replacePreferences: true,
        ),
      ),
      throwsException,
    );

    expect(
      harness.savedStateId,
      'eastmarch',
      reason: 'the server already holds eastmarch',
    );
  });

  test('a recreated installation gets the known preferences again', () async {
    const known = NotificationPreferences(
      officialAlertLevels: [],
      threatTypes: [],
      signalKinds: [
        SignalKindPreference(
          signalKind: SignalKind.info,
          displayEnabled: false,
          textToSpeech: false,
        ),
      ],
    );
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(stateId: 'lakeshire'),
      recreatedId: 'install-2',
      knownPreferences: known,
    );

    await harness.coordinator.persist(
      const LocationPersistRequest(
        stateId: 'lakeshire',
        locationMode: LocationMode.manual,
      ),
    );

    expect(harness.savedInstallationId, 'install-2');
    expect(harness.preferenceSaves, 1);
    expect(harness.lastPreferences, ('install-2', known));
  });

  test('saving notification preferences sends no location', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(stateId: 'lakeshire'),
    );

    await harness.coordinator.saveNotificationPreferences(
      NotificationPreferences.empty,
    );

    expect(harness.locationSaves, 0);
    expect(harness.preferenceSaves, 1);
    expect(harness.lastPreferences?.$1, 'install-1');
  });

  test('loading preferences of an installation the server does not know '
      'creates one with the saved region and loads again', () async {
    const known = NotificationPreferences(
      officialAlertLevels: [],
      threatTypes: [],
      signalKinds: [
        SignalKindPreference(
          signalKind: SignalKind.info,
          displayEnabled: false,
          textToSpeech: false,
        ),
      ],
    );
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(
        stateId: 'lakeshire',
        communityId: 'city',
        locationMode: LocationMode.followLocation,
      ),
      unknownInstallationId: 'install-1',
      knownPreferences: known,
    );

    await harness.coordinator.loadNotificationSettings();

    expect(harness.preferenceLoads, ['install-1', 'install-2']);
    expect(harness.locationSaveIds, [null]);
    expect(harness.savedInstallationId, 'install-2');
    expect(harness.lastPreferences, ('install-2', known));
    expect(harness.savedStateId, isNull, reason: 'the region is unchanged');
  });

  test('saving preferences for an installation the server does not know '
      'creates one and saves them there', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(stateId: 'lakeshire'),
      unknownInstallationId: 'install-1',
      knownPreferences: NotificationPreferences.empty,
    );

    await harness.coordinator.saveNotificationPreferences(
      NotificationPreferences.empty,
    );

    expect(harness.locationSaveIds, [null]);
    expect(harness.savedInstallationId, 'install-2');
    expect(harness.preferenceSaves, 1);
    expect(harness.lastPreferences?.$1, 'install-2');
  });

  test('an unknown installation without a saved state is reported', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(),
      unknownInstallationId: 'install-1',
    );

    await expectLater(
      harness.coordinator.loadNotificationSettings(),
      throwsA(isA<DioException>()),
    );
    expect(harness.locationSaves, 0);
  });

  test('a failed load says so, not that saving failed', () async {
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(stateId: 'lakeshire'),
      failLoad: true,
    );
    final container = ProviderContainer(
      overrides: [
        settingsCoordinatorProvider.overrideWithValue(harness.coordinator),
      ],
    );
    addTearDown(container.dispose);

    await container.read(notificationEditorProvider.notifier).load();

    final editor = container.read(notificationEditorProvider);
    expect(editor.loading, isFalse);
    expect(editor.message?.text, 'Could not load settings. Please try again.');
    expect(editor.message?.kind, SettingsMessageKind.error);
  });

  test('notification save without an state keeps the draft', () async {
    // Without an installation the preferences need the saved region to
    // create one.
    final harness = SettingsHarness(
      savedRegion: const SavedRegion(),
      installationId: null,
    );
    final container = ProviderContainer(
      overrides: [
        settingsCoordinatorProvider.overrideWithValue(harness.coordinator),
      ],
    );
    addTearDown(container.dispose);

    await container.read(notificationEditorProvider.notifier).load();
    container
        .read(notificationEditorProvider.notifier)
        .update(NotificationPreferences.empty);
    final saved = await container
        .read(notificationEditorProvider.notifier)
        .save();

    final editor = container.read(notificationEditorProvider);
    expect(saved, isFalse);
    expect(editor.message?.text, 'Select a state first');
    expect(editor.message?.kind, SettingsMessageKind.error);
    expect(editor.dirty, isTrue);
    expect(harness.savedStateId, isNull);
  });
}

class SettingsHarness {
  SettingsHarness({
    required this.savedRegion,
    this.failSave = false,
    this.communityCount = 1,
    this.installationId = 'install-1',
    this.failPreferences = false,
    this.recreatedId,
    this.knownPreferences,
    this.failLoad = false,
    this.unknownInstallationId,
  });

  /// The server answers 404 for this installation; creating one returns
  /// `install-2`.
  final String? unknownInstallationId;

  /// Installation ids of `GET /preferences` requests, in order.
  final preferenceLoads = <String>[];

  /// Installation ids of location saves, in order (null creates one).
  final locationSaveIds = <String?>[];

  /// `PUT /preferences` fails.
  final bool failPreferences;

  /// The server does not know [installationId] and creates this one.
  final String? recreatedId;
  final NotificationPreferences? knownPreferences;

  /// The catalogue cannot be loaded.
  final bool failLoad;
  String? savedInstallationId;
  var locationSaves = 0;
  (String, NotificationPreferences)? lastPreferences;

  final SavedRegion savedRegion;
  final String? installationId;
  final int communityCount;
  bool failSave;
  String? savedStateId;
  String? savedMode;
  bool clearedCommunity = false;
  var preferenceSaves = 0;

  late final SettingsCoordinator coordinator = SettingsCoordinator(
    readRegion: () async => savedRegion,
    readInstallationId: () async => installationId,
    saveInstallationId: (id) async => savedInstallationId = id,
    saveRegion:
        ({communityId, stateId, locationMode, clearCommunity = false}) async {
          savedStateId = stateId;
          savedMode = locationMode;
          clearedCommunity = clearCommunity;
        },
    loadStates: ({required bool forceRefresh}) async {
      return RegionCatalog(version: '1', items: [_stateRegion()]);
    },
    loadCommunities: (stateId, {required bool forceRefresh}) async {
      return RegionCatalog(
        version: '1',
        items: communityCount <= 1
            ? [_community()]
            : [
                for (var index = 0; index < communityCount; index++)
                  AdminRegion(
                    id: 'community-$index',
                    name: 'Community $index',
                    type: 'COMMUNITY',
                    parentId: 'lakeshire',
                  ),
              ],
      );
    },
    saveInstallationLocation:
        ({
          installationId,
          communityId,
          required String stateId,
          required LocationMode locationMode,
        }) async {
          locationSaves += 1;
          locationSaveIds.add(installationId);
          if (failSave) {
            throw Exception('offline');
          }
          if (installationId == null && unknownInstallationId != null) {
            return 'install-2';
          }
          return recreatedId ?? installationId ?? 'install-1';
        },
    loadCatalog: () async {
      if (failLoad) {
        throw Exception('offline');
      }
      return const [];
    },
    loadPreferences: (id) async {
      preferenceLoads.add(id);
      _failIfUnknown(id);
      return NotificationPreferences.empty;
    },
    savePreferences: (id, preferences) async {
      if (failPreferences) {
        throw Exception('offline');
      }
      _failIfUnknown(id);
      preferenceSaves += 1;
      lastPreferences = (id, preferences);
    },
    readKnownPreferences: () async => knownPreferences,
  );
}

extension on SettingsHarness {
  void _failIfUnknown(String installationId) {
    if (installationId == unknownInstallationId) {
      throw DioException(
        requestOptions: RequestOptions(path: '/preferences'),
        response: Response<void>(
          requestOptions: RequestOptions(path: '/preferences'),
          statusCode: 404,
        ),
        type: DioExceptionType.badResponse,
      );
    }
  }
}

AdminRegion _stateRegion() {
  return const AdminRegion(id: 'lakeshire', name: 'Lakeshire', type: 'STATE');
}

AdminRegion _community() {
  return const AdminRegion(
    id: 'city',
    name: 'Lakeshire Harbour',
    type: 'COMMUNITY',
    parentId: 'lakeshire',
  );
}
