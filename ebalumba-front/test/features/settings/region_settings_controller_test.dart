import 'dart:async';

import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/device_settings.dart';
import 'package:ebalumba_front/features/location/domain/region_locator.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_controller.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/l10n.dart';

void main() {
  test('loads the saved region and is not dirty', () async {
    final harness = _Harness(stateId: 'lakeshire', communityId: 'city');

    await harness.controller.load();

    expect(harness.controller.state.stateId, 'lakeshire');
    expect(harness.controller.state.communityId, 'city');
    expect(harness.controller.state.locationMode, LocationMode.manual);
    expect(harness.controller.state.dirty, isFalse);
    expect(harness.controller.state.canSave, isFalse);
  });

  test('changing state clears the community and loads its list', () async {
    final harness = _Harness(stateId: 'lakeshire', communityId: 'city');

    await harness.controller.load();
    await harness.controller.selectState('eastmarch');

    expect(harness.controller.state.stateId, 'eastmarch');
    expect(harness.controller.state.communityId, isNull);
    expect(harness.controller.state.communities.map((item) => item.id), [
      'eastmarch-community',
      'ashford',
    ]);
    expect(harness.controller.state.dirty, isTrue);
  });

  test('clearing state cascades to the community and blocks save', () async {
    final harness = _Harness(stateId: 'lakeshire', communityId: 'city');
    await harness.controller.load();

    harness.controller.clearState();

    expect(harness.controller.state.stateId, isNull);
    expect(harness.controller.state.communityId, isNull);
    expect(harness.controller.state.communities, isEmpty);
    expect(harness.controller.state.canSave, isFalse);

    expect(await harness.controller.save(), isFalse);
    expect(harness.saved, isNull);
    expect(
      harness.controller.state.message?.text,
      testL10n.settingsStateRequired,
    );
    expect(harness.controller.state.message?.kind, SettingsMessageKind.error);
  });

  test('clearing a new draft back to empty is not a save', () async {
    final harness = _Harness();
    await harness.controller.load();

    await harness.controller.selectState('lakeshire');
    harness.controller.clearState();

    expect(harness.controller.state.dirty, isFalse);
    expect(harness.saved, isNull);
    expect(harness.controller.state.savedStateId, isNull);
  });

  test(
    'whole state and follow mode persist only ids and location mode',
    () async {
      // Without a fix the draft keeps the chosen whole state.
      final harness = _Harness(
        stateId: 'lakeshire',
        communityId: 'city',
        failShot: true,
      );
      await harness.controller.load();

      harness.controller.selectCommunity(null);
      await harness.controller.setFollowEnabled(true);
      expect(await harness.controller.save(), isTrue);

      expect(harness.saved?.stateId, 'lakeshire');
      expect(harness.saved?.communityId, isNull);
      expect(harness.saved?.locationMode, LocationMode.followLocation);
      expect(harness.saved?.replacePreferences, isFalse);
      expect(harness.controller.state.dirty, isFalse);
      expect(harness.controller.state.desiredFollow, isTrue);
    },
  );

  test(
    'detected region is draft until save and uses DETECT_ON_REQUEST',
    () async {
      final harness = _Harness(stateId: 'lakeshire');
      await harness.controller.load();

      harness.controller.applyDetectedRegion(
        stateId: 'eastmarch',
        communityId: 'ashford',
      );

      expect(harness.saved, isNull);
      expect(harness.controller.state.stateId, 'eastmarch');
      expect(harness.controller.state.communityId, 'ashford');
      expect(
        harness.controller.state.locationMode,
        LocationMode.detectOnRequest,
      );
      expect(harness.controller.state.dirty, isTrue);

      await harness.controller.save();
      expect(harness.saved?.locationMode, LocationMode.detectOnRequest);
      expect(harness.saved?.communityId, 'ashford');
    },
  );

  test('a failed save keeps the draft', () async {
    final harness = _Harness(stateId: 'lakeshire', failSave: true);
    await harness.controller.load();
    harness.controller.selectCommunity('city');

    expect(await harness.controller.save(), isFalse);

    expect(harness.controller.state.communityId, 'city');
    expect(harness.controller.state.dirty, isTrue);
    expect(harness.controller.state.busy, isFalse);
    expect(harness.controller.state.message?.kind, SettingsMessageKind.error);
  });

  test('repeated failures produce distinct messages', () async {
    final harness = _Harness(stateId: 'lakeshire', failSave: true);
    await harness.controller.load();
    harness.controller.selectCommunity('city');

    await harness.controller.save();
    final first = harness.controller.state.message;
    await harness.controller.save();
    final second = harness.controller.state.message;

    expect(first, isNotNull);
    expect(second, isNot(first));
    expect(second?.text, first?.text);
  });

  test(
    'permission and service state are tracked separately from the draft',
    () async {
      final harness = _Harness(
        stateId: 'lakeshire',
        locationMode: 'FOLLOW_LOCATION',
      );
      await harness.controller.load();

      expect(
        harness.controller.state.serviceState,
        TravelServiceState.suspendedBySystem,
      );

      await harness.controller.resumeTravel();

      expect(harness.controller.state.serviceState, TravelServiceState.running);
      expect(harness.controller.state.desiredFollow, isTrue);
      expect(
        harness.controller.state.permission,
        RegionPermissionState.precise,
      );
      expect(harness.controller.state.dirty, isFalse);
    },
  );

  test(
    'precise detection fills state and community without a warning',
    () async {
      final harness = _Harness(stateId: 'lakeshire');
      await harness.controller.load();

      await harness.controller.detectCurrentRegion();

      final state = harness.controller.state;
      expect(state.stateId, 'eastmarch');
      expect(state.communityId, 'ashford');
      expect(state.communities.map((item) => item.id), contains('ashford'));
      expect(state.foundLabel, contains('Ashford'));
      expect(state.message, isNull);
      expect(state.detecting, isFalse);
      expect(harness.saved, isNull);
    },
  );

  test('approximate permission still selects state and community with a '
      'warning', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      permission: RegionPermissionState.approximateOnly,
      samplePrecise: false,
    );
    await harness.controller.load();

    await harness.controller.detectCurrentRegion();

    final state = harness.controller.state;
    expect(state.stateId, 'eastmarch');
    expect(state.communityId, 'ashford');
    expect(state.message?.kind, SettingsMessageKind.warning);
    expect(state.message?.text, contains('10 km'));
  });

  test('an imprecise fix with precise permission also warns', () async {
    final harness = _Harness(stateId: 'lakeshire', samplePrecise: false);
    await harness.controller.load();

    await harness.controller.detectCurrentRegion();

    expect(harness.controller.state.communityId, 'ashford');
    expect(harness.controller.state.message?.kind, SettingsMessageKind.warning);
  });

  test('denied permission keeps the draft and reports an error', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      permission: RegionPermissionState.denied,
    );
    await harness.controller.load();

    await harness.controller.detectCurrentRegion();

    expect(harness.controller.state.stateId, 'lakeshire');
    expect(harness.controller.state.message?.kind, SettingsMessageKind.error);
    expect(harness.location.shots, 0);
  });

  test('travel mode is refused without location access', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      permission: RegionPermissionState.denied,
    );
    await harness.controller.load();

    await harness.controller.setFollowEnabled(true);

    expect(harness.controller.state.desiredFollow, isFalse);
    expect(harness.controller.state.message?.kind, SettingsMessageKind.error);
    expect(harness.location.starts, 0);
  });

  test(
    'approximate travel mode is a draft that starts the service on save',
    () async {
      final harness = _Harness(
        stateId: 'lakeshire',
        permission: RegionPermissionState.approximateOnly,
      );
      await harness.controller.load();

      await harness.controller.setFollowEnabled(true);
      expect(harness.location.permissionRequests, 1);

      expect(harness.controller.state.desiredFollow, isTrue);
      expect(
        harness.controller.state.message?.kind,
        SettingsMessageKind.warning,
      );
      expect(harness.location.starts, 0);

      expect(await harness.controller.save(), isTrue);

      expect(harness.saved?.locationMode, LocationMode.followLocation);
      expect(harness.location.starts, 1);
      expect(harness.location.lastPrecise, isFalse);
      expect(harness.controller.state.serviceState, TravelServiceState.running);
    },
  );

  test('turning travel mode off stops the service only after save', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      locationMode: 'FOLLOW_LOCATION',
      running: true,
    );
    await harness.controller.load();

    await harness.controller.setFollowEnabled(false);
    expect(harness.location.stops, 0);

    await harness.controller.save();

    expect(harness.location.stops, 1);
    expect(harness.saved?.locationMode, LocationMode.manual);
    expect(harness.controller.state.serviceState, TravelServiceState.stopped);
  });

  test('a service stopped by the system can be resumed', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      locationMode: 'FOLLOW_LOCATION',
    );
    await harness.controller.load();
    expect(
      harness.controller.state.serviceState,
      TravelServiceState.suspendedBySystem,
    );

    await harness.controller.resumeTravel();

    expect(harness.location.starts, 1);
    expect(harness.location.lastPrecise, isTrue);
    expect(harness.controller.state.serviceState, TravelServiceState.running);
    expect(harness.saved, isNull);
  });

  test('loads the time of the last travel fix', () async {
    final at = DateTime(2026, 9, 30, 14, 32);
    final harness = _Harness(
      stateId: 'lakeshire',
      locationMode: 'FOLLOW_LOCATION',
      lastUpdate: at,
    );

    await harness.controller.load();

    expect(harness.controller.state.travelLastUpdate, at);
  });

  test('approximate one-shot asks for a balanced, not a GPS fix', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      permission: RegionPermissionState.approximateOnly,
      samplePrecise: false,
    );
    await harness.controller.load();

    await harness.controller.detectCurrentRegion();

    expect(harness.location.requestedPrecise, isFalse);
    expect(harness.controller.state.communityId, 'ashford');
  });

  test('turning travel mode on replaces a hand-picked region with the '
      'current place and locks manual selection', () async {
    final harness = _Harness(stateId: 'lakeshire');
    await harness.controller.load();

    await harness.controller.setFollowEnabled(true);

    final state = harness.controller.state;
    expect(state.desiredFollow, isTrue);
    expect(state.stateId, 'eastmarch');
    expect(state.communityId, 'ashford');
    expect(state.foundLabel, contains('Ashford'));

    await harness.controller.selectState('lakeshire');
    harness.controller.clearState();
    expect(harness.controller.state.stateId, 'eastmarch');

    await harness.controller.save();
    expect(harness.saved?.stateId, 'eastmarch');
    expect(harness.saved?.locationMode, LocationMode.followLocation);
  });

  test('travel mode stays on when the place cannot be found yet', () async {
    final harness = _Harness(stateId: 'lakeshire', failShot: true);
    await harness.controller.load();

    await harness.controller.setFollowEnabled(true);

    final state = harness.controller.state;
    expect(state.desiredFollow, isTrue);
    expect(state.stateId, 'lakeshire');
    expect(state.detecting, isFalse);
    expect(state.message?.kind, SettingsMessageKind.warning);
    expect(state.message?.text, testL10n.travelPendingDetection);
  });

  test('turning travel mode off unlocks manual selection', () async {
    final harness = _Harness(stateId: 'lakeshire');
    await harness.controller.load();
    await harness.controller.setFollowEnabled(true);

    await harness.controller.setFollowEnabled(false);
    await harness.controller.selectState('lakeshire');

    expect(harness.controller.state.stateId, 'lakeshire');
    expect(harness.controller.state.desiredFollow, isFalse);
  });

  test('without any region a failed detection keeps manual selection '
      '(first run or abroad)', () async {
    final harness = _Harness(failShot: true);
    await harness.controller.load();

    await harness.controller.setFollowEnabled(true);

    final state = harness.controller.state;
    expect(state.desiredFollow, isFalse);
    expect(state.stateId, isNull);
    expect(state.message?.text, testL10n.travelNeedsRegion);

    await harness.controller.selectState('lakeshire');
    expect(harness.controller.state.stateId, 'lakeshire');
  });

  test('a fix outside every state asks for a manual choice', () async {
    final harness = _Harness(stateId: 'lakeshire', farAway: true);
    await harness.controller.load();

    await harness.controller.detectCurrentRegion();

    expect(harness.controller.state.stateId, 'lakeshire');
    expect(
      harness.controller.state.message?.text,
      testL10n.regionDetectOutside,
    );
  });

  test('save is available right after travel mode found the place', () async {
    final harness = _Harness(stateId: 'lakeshire');
    await harness.controller.load();

    await harness.controller.setFollowEnabled(true);

    expect(harness.controller.state.detecting, isFalse);
    expect(harness.controller.state.canSave, isTrue);
  });

  test('a location call that never returns does not lock saving', () async {
    final harness = _Harness(
      stateId: 'lakeshire',
      hangShot: true,
      detectTimeout: const Duration(milliseconds: 20),
    );
    await harness.controller.load();

    await harness.controller.setFollowEnabled(true);

    final state = harness.controller.state;
    expect(state.detecting, isFalse);
    expect(state.desiredFollow, isTrue);
    expect(state.canSave, isTrue);
    expect(state.message?.text, testL10n.travelPendingDetection);
  });

  test(
    'a fix arriving after the timeout leaves a hand-picked region alone',
    () async {
      final lateShot = Completer<RegionFixSample?>();
      final harness = _Harness(
        stateId: 'lakeshire',
        pendingShot: lateShot,
        detectTimeout: const Duration(milliseconds: 20),
      );
      await harness.controller.load();

      await harness.controller.detectCurrentRegion();
      expect(harness.controller.state.detecting, isFalse);
      expect(
        harness.controller.state.message?.text,
        testL10n.regionDetectTimeout,
      );

      await harness.controller.selectState('lakeshire');
      harness.controller.selectCommunity('lakeshire-community');
      // The fix is in Ashford, Eastmarch.
      lateShot.complete(
        const RegionFixSample(
          precise: true,
          latitude: 48.5,
          longitude: -20.0,
          accuracyMeters: 20,
        ),
      );
      await pumpEventQueue();

      final state = harness.controller.state;
      expect(state.stateId, 'lakeshire');
      expect(state.communityId, 'lakeshire-community');
      expect(state.detectionMethod, RegionDetectionMethod.manual);
      expect(state.foundLabel, isNull);
      expect(state.message?.text, testL10n.regionDetectTimeout);
    },
  );
}

class _Harness {
  _Harness({
    this.stateId,
    this.communityId,
    this.locationMode = 'MANUAL',
    this.failSave = false,
    RegionPermissionState permission = RegionPermissionState.precise,
    bool samplePrecise = true,
    bool running = false,
    bool failShot = false,
    bool farAway = false,
    bool hangShot = false,
    Completer<RegionFixSample?>? pendingShot,
    Duration detectTimeout = const Duration(seconds: 40),
    DateTime? lastUpdate,
  }) : location = _ScriptedLocation(
         permission: permission,
         precise: samplePrecise,
         running: running,
         failShot: failShot,
         farAway: farAway,
         hangShot: hangShot,
         pendingShot: pendingShot,
       ) {
    controller = RegionSettingsController(
      l10n: testL10n,
      loadSavedRegion: () async => SavedRegion(
        stateId: stateId,
        communityId: communityId,
        locationMode: locationModeFromString(locationMode),
      ),
      loadStates: ({required bool forceRefresh}) async {
        return RegionCatalog(
          version: '1',
          items: [
            _box('lakeshire', 'Lakeshire', 'STATE', -26, -24, 45, 47),
            _box('eastmarch', 'Eastmarch', 'STATE', -21, -19, 48, 49),
          ],
        );
      },
      loadCommunities: (id, {required bool forceRefresh}) async {
        if (id == 'eastmarch') {
          return RegionCatalog(
            version: '1',
            items: [
              _box(
                'eastmarch-community',
                'Community',
                'COMMUNITY',
                -21,
                -20.6,
                48,
                48.2,
              ),
              _box('ashford', 'Ashford', 'COMMUNITY', -20.5, -19.5, 48.2, 48.8),
            ],
          );
        }
        return RegionCatalog(
          version: '1',
          items: [
            AdminRegion(
              id: '$id-community',
              name: 'Community',
              type: 'COMMUNITY',
              parentId: id,
            ),
          ],
        );
      },
      persist: (request) async {
        if (failSave) {
          throw Exception('offline');
        }
        saved = request;
      },
      locator: location,
      travel: location,
      deviceSettings: location,
      readTravelLastUpdate: () async => lastUpdate,
      detectTimeout: detectTimeout,
    );
  }

  final String? stateId;
  final String? communityId;
  final String locationMode;
  final bool failSave;
  final _ScriptedLocation location;
  late final RegionSettingsController controller;
  LocationPersistRequest? saved;
}

class _ScriptedLocation
    implements RegionLocator, TravelServiceControl, DeviceSettings {
  _ScriptedLocation({
    required this.permission,
    required this.precise,
    this.running = false,
    this.failShot = false,
    this.farAway = false,
    this.hangShot = false,
    this.pendingShot,
  });

  /// The platform call never returns.
  final bool hangShot;

  /// The platform call returns when the test completes it.
  final Completer<RegionFixSample?>? pendingShot;

  final bool failShot;

  /// A fix in another country, far from every state.
  final bool farAway;

  final RegionPermissionState permission;
  final bool precise;
  bool running;
  var shots = 0;
  var starts = 0;
  var stops = 0;
  bool? lastPrecise;
  bool? requestedPrecise;

  var permissionRequests = 0;

  @override
  Future<RegionPermissionState> ensurePrecisePermission() async {
    permissionRequests += 1;
    return permission;
  }

  @override
  Future<RegionFixSample?> takeOneShot({required bool precise}) async {
    shots += 1;
    requestedPrecise = precise;
    if (hangShot) {
      return Completer<RegionFixSample?>().future;
    }
    final pending = pendingShot;
    if (pending != null) {
      return pending.future;
    }
    if (failShot) {
      return null;
    }
    return RegionFixSample(
      precise: this.precise,
      latitude: farAway ? 10.0 : 48.5,
      longitude: farAway ? 10.0 : -20.0,
      accuracyMeters: this.precise ? 20 : 3000,
    );
  }

  @override
  Future<TravelServiceState> readState() async =>
      running ? TravelServiceState.running : TravelServiceState.stopped;

  @override
  Future<TravelServiceState> start({required bool precise}) async {
    starts += 1;
    lastPrecise = precise;
    running = true;
    return TravelServiceState.running;
  }

  @override
  Future<TravelServiceState> stop() async {
    stops += 1;
    running = false;
    return TravelServiceState.stopped;
  }

  @override
  Future<bool> openBatterySettings() async => false;

  @override
  Future<bool> openAppSettings() async => false;

  @override
  Future<void> requestNotificationPermission() async {}

  @override
  Stream<void> get regionChanges => const Stream.empty();
}

AdminRegion _box(
  String id,
  String name,
  String type,
  double west,
  double east,
  double south,
  double north,
) {
  return AdminRegion(
    id: id,
    name: name,
    type: type,
    geometry: GeoJsonPolygonGeometry.tryParse({
      'type': 'Polygon',
      'coordinates': [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    }),
  );
}
