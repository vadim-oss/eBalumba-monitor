import 'package:dio/dio.dart';
import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/recording_api_client.dart';
import '../support/silent_sse_client.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({
      'installation_id': 'install-1',
      'state_id': 'lakeshire',
    });
  });

  test('a failed catalogue load is requested again on the next read', () async {
    final api = _FlakyCatalogueApi(failures: 1);
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);
    final coordinator = container.read(settingsCoordinatorProvider);

    await expectLater(
      coordinator.loadNotificationPreferences(),
      throwsA(isA<DioException>()),
    );
    final preferences = await coordinator.loadNotificationPreferences();

    expect(api.catalogueRequests, 2);
    expect(preferences.threatTypes.map((item) => item.threatType), [
      ThreatType.wildfire,
    ]);
    expect(
      (await container.read(threatTypeCatalogProvider.future)).single.id,
      'WILDFIRE',
    );
  });

  test('a successful catalogue load is kept', () async {
    final api = _FlakyCatalogueApi(failures: 0);
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);
    final coordinator = container.read(settingsCoordinatorProvider);

    await coordinator.loadNotificationPreferences();
    await coordinator.loadNotificationPreferences();

    expect(api.catalogueRequests, 1);
  });

  test(
    'the live-update resync loads preferences again after a failure',
    () async {
      final api = _FlakyCatalogueApi(failures: 1);
      final container = ProviderContainer(
        overrides: [
          apiClientProvider.overrideWithValue(api),
          sseClientProvider.overrideWithValue(SilentSseClient()),
        ],
      );
      addTearDown(container.dispose);

      await expectLater(
        container.read(notificationPreferencesProvider.notifier).reload(),
        throwsA(isA<DioException>()),
      );
      expect(
        container.read(notificationPreferencesProvider),
        NotificationPreferences.empty,
      );

      container.read(liveUpdatesProvider);
      await pumpEventQueue();

      expect(api.catalogueRequests, 2);
      expect(
        container
            .read(notificationPreferencesProvider)
            .threatTypes
            .map((item) => item.threatType),
        [ThreatType.wildfire],
      );
    },
  );
  test('a failed preference load is reported and loaded again on the next '
      'live-update resync', () async {
    final api = _FlakyCatalogueApi(failures: 0, preferenceFailures: 1);
    final container = ProviderContainer(
      overrides: [
        apiClientProvider.overrideWithValue(api),
        sseClientProvider.overrideWithValue(SilentSseClient()),
      ],
    );
    addTearDown(container.dispose);

    await expectLater(
      container.read(notificationPreferencesProvider.notifier).reload(),
      throwsA(isA<DioException>()),
    );
    expect(container.read(notificationPreferencesLoadFailedProvider), isTrue);
    expect(
      container.read(notificationPreferencesProvider),
      NotificationPreferences.empty,
    );

    container.read(liveUpdatesProvider);
    await pumpEventQueue();

    expect(api.preferenceRequests, 2);
    expect(container.read(notificationPreferencesLoadFailedProvider), isFalse);
    expect(
      container
          .read(notificationPreferencesProvider)
          .threatTypes
          .map((item) => item.threatType),
      [ThreatType.wildfire],
    );
  });
}

/// `GET /catalog/threat-types` fails [failures] times, then lists Wildfire;
/// `GET /preferences` fails [preferenceFailures] times.
class _FlakyCatalogueApi extends RecordingApiClient {
  _FlakyCatalogueApi({required this.failures, this.preferenceFailures = 0});

  int failures;
  int preferenceFailures;
  var catalogueRequests = 0;
  var preferenceRequests = 0;

  @override
  Future<Response<T>> get<T>(String path, {Map<String, dynamic>? query}) async {
    if (path == '/preferences') {
      preferenceRequests += 1;
      if (preferenceFailures > 0) {
        preferenceFailures -= 1;
        throw DioException(
          requestOptions: RequestOptions(path: path),
          type: DioExceptionType.connectionError,
        );
      }
    }
    if (path != '/catalog/threat-types') {
      return super.get<T>(path, query: query);
    }
    catalogueRequests += 1;
    if (failures > 0) {
      failures -= 1;
      throw DioException(
        requestOptions: RequestOptions(path: path),
        type: DioExceptionType.connectionError,
      );
    }
    return Response<T>(
      requestOptions: RequestOptions(path: path),
      data:
          <dynamic>[
                {
                  'id': 'WILDFIRE',
                  'displayName': 'Wildfire',
                  'icon': 'local_fire_department',
                  'mapColor': '#D35400',
                  'speechLabel': 'wildfire',
                },
              ]
              as T,
      statusCode: 200,
    );
  }
}
