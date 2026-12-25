import 'dart:async';

import 'package:dio/dio.dart';
import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/core/notifications/alert_sound_service.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:ebalumba_front/core/speech/threat_speech_service.dart';
import 'package:ebalumba_front/features/location/data/geo_repository.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/presentation/home_page.dart';
import 'package:ebalumba_front/features/map/presentation/imprecise_threat_overlay.dart';
import 'package:ebalumba_front/features/map/presentation/region_map.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_panel.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/l10n.dart';
import '../../support/silent_sse_client.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({
      'installation_id': 'install-1',
      'state_id': 'LAKESHIRE',
    });
  });

  testWidgets(
    'home shows Lakeshire with its official alert, hazards and advisory',
    (tester) async {
      tester.view.physicalSize = const Size(900, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            apiClientProvider.overrideWithValue(_CatalogueApi()),
            geoRepositoryProvider.overrideWithValue(_ArcadiaGeoRepository()),
            sseClientProvider.overrideWithValue(SilentSseClient()),
            localNotificationServiceProvider.overrideWithValue(
              _UnavailableNotifications(),
            ),
          ],
          child: const MaterialApp(
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: HomePage(),
          ),
        ),
      );
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }

      final appBar = find.byType(AppBar);
      expect(
        find.descendant(of: appBar, matching: find.text('Lakeshire')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: appBar, matching: find.byIcon(Icons.thunderstorm)),
        findsOneWidget,
      );
      expect(find.byTooltip('Severe weather warning'), findsOneWidget);
      expect(
        find.descendant(of: appBar, matching: find.byIcon(Icons.flood)),
        findsNothing,
        reason: 'the Eastmarch flood warning does not cover Lakeshire',
      );

      expect(find.byType(TerritoryMap), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(ImpreciseThreatOverlay),
          matching: find.text('Wildfire · Lakeshire'),
        ),
        findsOneWidget,
      );

      final panel = find.byType(ThreatPanel);
      expect(
        find.descendant(of: panel, matching: find.byType(ListTile)),
        findsNWidgets(4),
      );
      expect(
        find.descendant(of: panel, matching: find.text('Tornado')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.text('Flash flood')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.text('Wildfire')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: panel,
          matching: find.textContaining('Lakeshire Harbour · '),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.textContaining('Willowbank')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.byIcon(Icons.tornado)),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.byIcon(Icons.flood)),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: panel,
          matching: find.byIcon(Icons.local_fire_department),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: panel,
          matching: find.text('Operational information'),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: panel,
          matching: find.text(
            'Weather service issued an advisory for Lakeshire',
          ),
        ),
        findsOneWidget,
      );

      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'official alerts are announced from the new state, live changes only',
    (tester) async {
      tester.view.physicalSize = const Size(900, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final api = _CatalogueApi(officialAlerts: _eastmarchOnly);
      final speech = _RecordingSpeech();
      final sound = _RecordingSound();

      await tester.pumpWidget(_home(api, speech: speech, sound: sound));
      await _settle(tester);
      final alerts = ProviderScope.containerOf(
        tester.element(find.byType(HomePage)),
      ).read(officialAlertsProvider.notifier);
      expect(speech.spoken, isEmpty, reason: 'the first snapshot is not news');
      expect(sound.plays, 0);

      // none -> RED: announced once, with the level of the new state.
      alerts.applyUpdate(_lakeshireUpdate(eventVersion: 1, active: true));
      await _settle(tester);
      expect(speech.spoken, [testL10n.officialAlertLevelSpeech('RED')]);
      expect(sound.plays, 1);

      // RED -> RED: nothing new.
      alerts.applyUpdate(_lakeshireUpdate(eventVersion: 2, active: true));
      await _settle(tester);
      expect(speech.spoken, hasLength(1));

      // RED -> none: a cleared alert is not announced.
      alerts.applyUpdate(_lakeshireUpdate(eventVersion: 3, active: false));
      await _settle(tester);
      expect(speech.spoken, hasLength(1));
      expect(sound.plays, 1);

      // A snapshot that brings RED back only primes the announcer, so a live
      // update at the same level stays silent.
      api.officialAlerts = _officialAlerts;
      await alerts.resync();
      await _settle(tester);
      expect(speech.spoken, hasLength(1));
      expect(sound.plays, 1);
      alerts.applyUpdate(_lakeshireUpdate(eventVersion: 4, active: true));
      await _settle(tester);
      expect(speech.spoken, hasLength(1));
      expect(sound.plays, 1);

      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets(
    'an alert known from a snapshot that arrived before the map stays silent',
    (tester) async {
      tester.view.physicalSize = const Size(900, 1800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final geometry = Completer<void>();
      final speech = _RecordingSpeech();
      final sound = _RecordingSound();

      await tester.pumpWidget(
        _home(
          _CatalogueApi(),
          speech: speech,
          sound: sound,
          geo: _ArcadiaGeoRepository(gate: geometry.future),
        ),
      );
      await _settle(tester);
      final container = ProviderScope.containerOf(
        tester.element(find.byType(HomePage)),
      );
      expect(
        container.read(officialAlertsProvider).alerts,
        isNotEmpty,
        reason: 'the snapshot is loaded while the map still waits',
      );
      expect(container.read(mapDataProvider).states, isEmpty);

      geometry.complete();
      await _settle(tester);
      expect(container.read(mapDataProvider).selectedStateId, 'LAKESHIRE');

      // The Red Lakeshire alert was already there: a newer version of it is
      // not news.
      container
          .read(officialAlertsProvider.notifier)
          .applyUpdate(_lakeshireUpdate(eventVersion: 4, active: true));
      await _settle(tester);
      expect(speech.spoken, isEmpty);
      expect(sound.plays, 0);

      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  testWidgets('an alert of a newly selected region is not announced', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(900, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues({
      'installation_id': 'install-1',
      'state_id': 'EASTMARCH',
    });
    final speech = _RecordingSpeech();
    final sound = _RecordingSound();

    await tester.pumpWidget(
      _home(_CatalogueApi(), speech: speech, sound: sound),
    );
    await _settle(tester);
    final container = ProviderScope.containerOf(
      tester.element(find.byType(HomePage)),
    );
    expect(container.read(mapDataProvider).selectedStateId, 'EASTMARCH');

    // Yellow Eastmarch -> Lakeshire with its Red alert.
    await tester.runAsync(() async {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('state_id', 'LAKESHIRE');
    });
    await container.read(savedRegionProvider.notifier).reload();
    await _settle(tester);
    expect(container.read(mapDataProvider).selectedStateId, 'LAKESHIRE');
    expect(speech.spoken, isEmpty);

    container
        .read(officialAlertsProvider.notifier)
        .applyUpdate(_lakeshireUpdate(eventVersion: 4, active: true));
    await _settle(tester);
    expect(speech.spoken, isEmpty);
    expect(sound.plays, 0);

    // A real change in the new region is still announced.
    container
        .read(officialAlertsProvider.notifier)
        .applyUpdate(_lakeshireUpdate(eventVersion: 5, active: false));
    await _settle(tester);
    container
        .read(officialAlertsProvider.notifier)
        .applyUpdate(_lakeshireUpdate(eventVersion: 6, active: true));
    await _settle(tester);
    expect(speech.spoken, [testL10n.officialAlertLevelSpeech('RED')]);

    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('failed notification settings show a notice with a retry', (
    tester,
  ) async {
    await tester.pumpWidget(_home(_CatalogueApi(preferenceFailures: 1)));
    await _settle(tester);

    expect(find.byType(PreferencesLoadFailedBanner), findsOneWidget);
    expect(find.text(testL10n.homePreferencesLoadFailed), findsOneWidget);
    expect(find.byType(ThreatPanel), findsOneWidget);

    await tester.tap(
      find.descendant(
        of: find.byType(PreferencesLoadFailedBanner),
        matching: find.text(testL10n.commonRetry),
      ),
    );
    await _settle(tester);

    expect(find.byType(PreferencesLoadFailedBanner), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('a second Back within two seconds closes the app', (
    tester,
  ) async {
    final pops = <MethodCall>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'SystemNavigator.pop') {
          pops.add(call);
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );

    await tester.pumpWidget(_home(_CatalogueApi()));
    await _settle(tester);

    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(find.text(testL10n.homeBackHint), findsOneWidget);
    expect(pops, isEmpty);

    // The window closes after two seconds: the next Back only warns again.
    await tester.pump(const Duration(seconds: 3));
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(pops, isEmpty);

    await tester.pump(const Duration(milliseconds: 500));
    await tester.binding.handlePopRoute();
    await tester.pump();
    expect(pops, hasLength(1));

    await tester.pumpWidget(const SizedBox.shrink());
  });
}

Widget _home(
  _CatalogueApi api, {
  _RecordingSpeech? speech,
  _RecordingSound? sound,
  _ArcadiaGeoRepository? geo,
}) {
  return ProviderScope(
    overrides: [
      apiClientProvider.overrideWithValue(api),
      geoRepositoryProvider.overrideWithValue(geo ?? _ArcadiaGeoRepository()),
      sseClientProvider.overrideWithValue(SilentSseClient()),
      localNotificationServiceProvider.overrideWithValue(
        _UnavailableNotifications(),
      ),
      threatSpeechServiceProvider.overrideWithValue(
        speech ?? _RecordingSpeech(),
      ),
      alertSoundServiceProvider.overrideWithValue(sound ?? _RecordingSound()),
    ],
    child: const MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: HomePage(),
    ),
  );
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

class _RecordingSpeech implements ThreatSpeechService {
  final spoken = <String>[];

  @override
  Future<void> speak({
    required String threatLabel,
    required String regionName,
  }) async {
    spoken.add(threatLabel);
  }

  @override
  Future<void> speakPhrase(String phrase) async => spoken.add(phrase);
}

class _RecordingSound implements AlertSoundService {
  var plays = 0;

  @override
  Future<void> play() async => plays += 1;
}

Map<String, dynamic> _square(double west, double south, double size) {
  return {
    'type': 'Polygon',
    'coordinates': [
      [
        [west, south],
        [west + size, south],
        [west + size, south + size],
        [west, south + size],
        [west, south],
      ],
    ],
  };
}

Map<String, dynamic> _point(double lon, double lat) {
  return {
    'type': 'Point',
    'coordinates': [lon, lat],
  };
}

class _ArcadiaGeoRepository extends GeoRepository {
  _ArcadiaGeoRepository({this.gate})
    : super(ApiClient(dio: Dio(BaseOptions(baseUrl: 'http://test'))));

  /// The state catalogue is answered once this completes.
  final Future<void>? gate;

  @override
  Future<RegionCatalog> states({bool forceRefresh = false}) async {
    await gate;
    return RegionCatalog.fromJson({
      'version': '1',
      'items': [
        {
          'id': 'LAKESHIRE',
          'name': 'Lakeshire',
          'type': 'STATE',
          'officialRegionCode': 'LAKESHIRE',
          'geometry': _square(-26, 43, 2),
        },
        {
          'id': 'EASTMARCH',
          'name': 'Eastmarch',
          'type': 'STATE',
          'officialRegionCode': 'EASTMARCH',
          'geometry': _square(-22, 45, 2),
        },
      ],
    });
  }

  @override
  Future<RegionCatalog> communities(
    String stateId, {
    bool forceRefresh = false,
  }) async {
    if (stateId != 'LAKESHIRE') {
      return const RegionCatalog(version: '1', items: []);
    }
    return RegionCatalog.fromJson({
      'version': '1',
      'items': [
        {
          'id': 'LAKESHIRE_HARBOUR',
          'name': 'Lakeshire Harbour',
          'type': 'COMMUNITY',
          'parentId': 'LAKESHIRE',
          'centerName': 'Lakeshire Harbour',
          'geometry': _square(-26, 43, 1),
          'center': _point(-25.5, 43.5),
        },
        {
          'id': 'WILLOWBANK',
          'name': 'Willowbank',
          'type': 'COMMUNITY',
          'parentId': 'LAKESHIRE',
          'centerName': 'Willowbank',
          'geometry': _square(-25, 43, 1),
          'center': _point(-24.5, 43.5),
        },
      ],
    });
  }
}

class _CatalogueApi extends ApiClient {
  _CatalogueApi({
    this.officialAlerts = _officialAlerts,
    this.preferenceFailures = 0,
  }) : super(dio: Dio(BaseOptions(baseUrl: 'http://test')));

  /// Body of `GET /official-alerts/current`; tests swap it between resyncs.
  Map<String, dynamic> officialAlerts;

  /// `GET /preferences` fails this many times.
  int preferenceFailures;

  @override
  Future<Response<T>> get<T>(String path, {Map<String, dynamic>? query}) async {
    if (path == '/preferences' && preferenceFailures > 0) {
      preferenceFailures -= 1;
      throw DioException(
        requestOptions: RequestOptions(path: path),
        type: DioExceptionType.connectionError,
      );
    }
    return _response<T>(path);
  }

  @override
  Future<Response<T>> post<T>(String path, {Object? data}) async {
    return _response<T>(path);
  }

  @override
  Future<Response<T>> put<T>(String path, {Object? data}) async {
    return _response<T>(path);
  }

  Response<T> _response<T>(String path) {
    final Object data = switch (path) {
      '/catalog/threat-types' => _threatTypes,
      '/threats/current' => _threats,
      '/info/current' => _info,
      '/official-alerts/current' => officialAlerts,
      '/installations' => <String, dynamic>{'id': 'install-1'},
      '/preferences' => _preferences,
      _ => <dynamic>[],
    };
    return Response<T>(
      requestOptions: RequestOptions(path: path),
      data: data as T,
      statusCode: 200,
    );
  }
}

const _threatTypes = <dynamic>[
  {
    'id': 'STORM',
    'displayName': 'Storm',
    'icon': 'thunderstorm',
    'mapColor': '#2980B9',
    'speechLabel': 'storm',
  },
  {
    'id': 'STORM_TORNADO',
    'parent': 'STORM',
    'displayName': 'Tornado',
    'icon': 'tornado',
    'mapColor': '#16A085',
    'speechLabel': 'tornado',
  },
  {
    'id': 'FLOOD',
    'displayName': 'Flood',
    'icon': 'flood',
    'mapColor': '#2E86DE',
    'speechLabel': 'flood',
  },
  {
    'id': 'FLOOD_FLASH',
    'parent': 'FLOOD',
    'displayName': 'Flash flood',
    'icon': 'flood',
    'mapColor': '#1F618D',
    'speechLabel': 'flash flood',
  },
  {
    'id': 'WILDFIRE',
    'displayName': 'Wildfire',
    'icon': 'local_fire_department',
    'mapColor': '#D35400',
    'speechLabel': 'wildfire',
  },
];

final _threats = <dynamic>[
  {
    'id': 'tornado-1',
    'version': 2,
    'threatType': 'STORM_TORNADO',
    'status': 'ACTIVE',
    'scopeType': 'COMMUNITY',
    'lastEvidenceAt': DateTime.now().toUtc().toIso8601String(),
    'region': {
      'stateId': 'LAKESHIRE',
      'stateName': 'Lakeshire',
      'communityId': 'LAKESHIRE_HARBOUR',
      'communityName': 'Lakeshire Harbour',
      'communityCenterName': 'Lakeshire Harbour',
    },
    'display': {
      'title': 'Tornado',
      'icon': 'tornado',
      'color': '#16A085',
      'speechLabel': 'tornado',
      'sound': 'hazard_alarm',
    },
  },
  {
    'id': 'flash-flood-1',
    'version': 1,
    'threatType': 'FLOOD_FLASH',
    'status': 'ACTIVE',
    'scopeType': 'COMMUNITY',
    'lastEvidenceAt': DateTime.now().toUtc().toIso8601String(),
    'region': {
      'stateId': 'LAKESHIRE',
      'stateName': 'Lakeshire',
      'communityId': 'WILLOWBANK',
      'communityName': 'Willowbank',
      'communityCenterName': 'Willowbank',
    },
    'display': {
      'title': 'Flash flood',
      'icon': 'flood',
      'color': '#1F618D',
      'speechLabel': 'flash flood',
      'sound': 'hazard_alarm',
    },
  },
  {
    'id': 'wildfire-1',
    'version': 1,
    'threatType': 'WILDFIRE',
    'status': 'ACTIVE',
    'scopeType': 'STATE',
    'lastEvidenceAt': DateTime.now().toUtc().toIso8601String(),
    'region': {'stateId': 'LAKESHIRE', 'stateName': 'Lakeshire'},
    'display': {
      'title': 'Wildfire',
      'icon': 'local_fire_department',
      'color': '#D35400',
      'speechLabel': 'wildfire',
      'sound': 'hazard_alarm',
    },
  },
];

final _info = <dynamic>[
  {
    'id': 'info-1',
    'version': 1,
    'status': 'ACTIVE',
    'horizon': 'SHORT_LIVED',
    'scopeType': 'STATE',
    'summary': 'Weather service issued an advisory for Lakeshire',
    'lastEvidenceAt': DateTime.now().toUtc().toIso8601String(),
    'expiresAt': DateTime.now()
        .toUtc()
        .add(const Duration(hours: 1))
        .toIso8601String(),
    'region': {'stateId': 'LAKESHIRE', 'stateName': 'Lakeshire'},
    'items': <dynamic>[],
  },
];

/// `GET /preferences` as the server lists it: Red alerts make a sound and
/// are spoken.
const _preferences = <String, dynamic>{
  'officialAlertLevels': [
    {'alertLevel': 'RED', 'soundEnabled': true, 'textToSpeech': true},
    {'alertLevel': 'YELLOW', 'soundEnabled': false, 'textToSpeech': false},
  ],
  'threatTypes': <dynamic>[],
  'signalKinds': [
    {'signalKind': 'INFO', 'displayEnabled': true, 'textToSpeech': false},
  ],
};

/// Snapshot without any alert relevant to Lakeshire.
const _eastmarchOnly = <String, dynamic>{
  'alerts': [
    {
      'id': 'official-eastmarch',
      'alertType': 'FLOOD',
      'color': '#2E86DE',
      'active': true,
      'alertLevel': 'YELLOW',
      'version': 1,
      'paintTargetRegionIds': ['EASTMARCH'],
      'activeAlerts': [
        {'type': 'FLOOD', 'alertLevel': 'YELLOW'},
      ],
    },
  ],
  'catalog': [
    {
      'type': 'SEVERE_WEATHER',
      'color': '#FF6B6B',
      'label': 'Severe weather warning',
      'priority': 2,
    },
  ],
};

/// `official-alert.updated` for Lakeshire.
Map<String, dynamic> _lakeshireUpdate({
  required int eventVersion,
  required bool active,
}) {
  return {
    'id': 'official-lakeshire',
    'alertType': 'SEVERE_WEATHER',
    'alertLevel': active ? 'RED' : null,
    'active': active,
    'activeAlerts': [
      if (active) {'type': 'SEVERE_WEATHER', 'alertLevel': 'RED'},
    ],
    'paintTargetRegionIds': ['LAKESHIRE'],
    'coverage': <dynamic>[],
    'color': '#FF6B6B',
    'label': 'Severe weather warning',
    'updatedAt': '2026-10-26T10:00:00Z',
    'eventVersion': eventVersion,
  };
}

const _officialAlerts = <String, dynamic>{
  'alerts': [
    {
      'id': 'official-lakeshire',
      'alertType': 'SEVERE_WEATHER',
      'color': '#FF6B6B',
      'active': true,
      'alertLevel': 'RED',
      'version': 3,
      'paintTargetRegionIds': ['LAKESHIRE'],
      'activeAlerts': [
        {'type': 'SEVERE_WEATHER', 'alertLevel': 'RED'},
      ],
      'label': 'Severe weather warning',
      'regionName': 'Lakeshire',
    },
    {
      'id': 'official-eastmarch',
      'alertType': 'FLOOD',
      'color': '#2E86DE',
      'active': true,
      'alertLevel': 'YELLOW',
      'version': 1,
      'paintTargetRegionIds': ['EASTMARCH'],
      'activeAlerts': [
        {'type': 'FLOOD', 'alertLevel': 'YELLOW'},
      ],
      'label': 'Flood warning',
      'regionName': 'Eastmarch',
    },
  ],
  'catalog': [
    {
      'type': 'SEVERE_WEATHER',
      'color': '#FF6B6B',
      'label': 'Severe weather warning',
      'priority': 2,
    },
    {
      'type': 'FLOOD',
      'color': '#2E86DE',
      'label': 'Flood warning',
      'priority': 3,
    },
  ],
};

/// System notifications refused, so the test does not reach the plugin.
class _UnavailableNotifications extends LocalNotificationService {
  _UnavailableNotifications()
    : super(l10n: testL10n, wanted: () async => false);

  @override
  Future<bool> initialize() async => false;

  @override
  Future<bool> requestPermission() async => false;
}
