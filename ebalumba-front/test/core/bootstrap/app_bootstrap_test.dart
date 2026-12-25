import 'package:dio/dio.dart';
import 'package:ebalumba_front/app/app.dart';
import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/bootstrap/app_bootstrap_page.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/core/storage/local_settings_store.dart';
import 'package:ebalumba_front/features/map/presentation/home_page.dart';
import 'package:ebalumba_front/features/onboarding/presentation/onboarding_page.dart';
import 'package:ebalumba_front/features/settings/presentation/region_settings_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../support/l10n.dart';
import '../../support/silent_sse_client.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  Future<void> pumpApp(WidgetTester tester, {LocalSettingsStore? store}) {
    return tester.pumpWidget(
      ProviderScope(
        overrides: [
          apiClientProvider.overrideWithValue(_ImmediateApi()),
          sseClientProvider.overrideWithValue(SilentSseClient()),
          if (store != null) settingsStoreProvider.overrideWithValue(store),
        ],
        child: const EbalumbaApp(),
      ),
    );
  }

  testWidgets('the bootstrap page shows a spinner until it has redirected', (
    tester,
  ) async {
    await pumpApp(tester);

    expect(find.byType(AppBootstrapPage), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(AppBootstrapPage),
        matching: find.byType(CircularProgressIndicator),
      ),
      findsOneWidget,
    );
  });

  testWidgets('onboarding is the only route after a first start', (
    tester,
  ) async {
    await pumpApp(tester);
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(find.byType(AppBootstrapPage), findsNothing);
    expect(find.byType(OnboardingPage), findsOneWidget);
    expect(find.text(testL10n.onboardingDisclaimer), findsOneWidget);
    expect(find.byType(RegionSettingsPage), findsOneWidget);
    expect(find.text(testL10n.commonContinue), findsOneWidget);
    expect(find.byType(BackButton), findsNothing);
    expect(
      tester.state<NavigatorState>(find.byType(Navigator)).canPop(),
      isFalse,
    );
  });

  testWidgets('home is the root route for a configured installation', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'installation_id': 'install-1',
      'state_id': 'state-lakeshire',
    });
    await pumpApp(tester);
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byType(OnboardingPage), findsNothing);
    expect(find.byType(HomePage), findsOneWidget);
    expect(find.byTooltip(testL10n.homeSettingsTooltip), findsOneWidget);
    expect(find.byType(BackButton), findsNothing);
    expect(
      tester.state<NavigatorState>(find.byType(Navigator)).canPop(),
      isFalse,
    );

    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets(
    'a failing settings store shows an error with retry, not onboarding',
    (tester) async {
      SharedPreferences.setMockInitialValues({
        'installation_id': 'install-1',
        'state_id': 'state-lakeshire',
      });
      final store = _FlakyStore(failures: 1);
      await pumpApp(tester, store: store);
      await tester.pump();
      await tester.pump();

      expect(find.byType(AppBootstrapPage), findsOneWidget);
      expect(find.byType(OnboardingPage), findsNothing);
      expect(find.text(testL10n.bootstrapFailed), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsNothing);

      await tester.tap(find.byKey(const Key('bootstrap-retry')));
      await tester.pump();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));

      expect(store.reads, greaterThan(store.failures));
      expect(find.byType(HomePage), findsOneWidget);

      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
}

/// Fails the first [failures] reads of the installation id, then works.
class _FlakyStore extends LocalSettingsStore {
  _FlakyStore({required this.failures});

  final int failures;
  var reads = 0;

  @override
  Future<String?> readInstallationId() {
    reads += 1;
    if (reads <= failures) {
      throw StateError('store unavailable');
    }
    return super.readInstallationId();
  }
}

class _ImmediateApi extends ApiClient {
  _ImmediateApi() : super(dio: Dio(BaseOptions(baseUrl: 'http://test')));

  @override
  Future<Response<T>> get<T>(String path, {Map<String, dynamic>? query}) async {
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
      _ when path.contains('/regions') => <String, dynamic>{
        'version': '1',
        'items': <dynamic>[],
      },
      '/official-alerts/current' => <String, dynamic>{
        'alerts': <dynamic>[],
        'catalog': <dynamic>[],
      },
      '/installations' => <String, dynamic>{'id': 'install-1'},
      '/preferences' => <String, dynamic>{},
      _ => <dynamic>[],
    };
    return Response<T>(
      requestOptions: RequestOptions(path: path),
      data: data as T,
      statusCode: 200,
    );
  }
}
