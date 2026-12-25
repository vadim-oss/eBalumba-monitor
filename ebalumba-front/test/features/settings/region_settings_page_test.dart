import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/location/application/location_providers.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/device_settings.dart';
import 'package:ebalumba_front/features/location/domain/region_locator.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_controller.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_notifier.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:ebalumba_front/features/settings/application/settings_coordinator.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/settings/presentation/region_settings_page.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  testWidgets('clearing a just chosen state in onboarding does not complete', (
    tester,
  ) async {
    final store = _Store();
    var completed = 0;
    await _pump(
      tester,
      store,
      home: Scaffold(
        body: RegionSettingsPage(
          showScaffold: false,
          confirmLabel: 'Continue',
          onCompleted: () => completed += 1,
        ),
      ),
    );

    final notifier = _notifier(tester);
    await notifier.selectState('lakeshire');
    await tester.pumpAndSettle();
    notifier.clearState();
    await tester.pumpAndSettle();

    expect(completed, 0);
    expect(find.text('Saved'), findsNothing);
    expect(store.saves, 0);
  });

  testWidgets('saving completes once and updates the saved region', (
    tester,
  ) async {
    final store = _Store();
    var completed = 0;
    await _pump(
      tester,
      store,
      home: Scaffold(
        body: RegionSettingsPage(
          showScaffold: false,
          onCompleted: () => completed += 1,
        ),
      ),
    );

    await _notifier(tester).selectState('lakeshire');
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('save-settings')));
    await tester.pumpAndSettle();

    expect(completed, 1);
    expect(store.saves, 1);
    expect(find.text('Saved'), findsOneWidget);
    final container = ProviderScope.containerOf(
      tester.element(find.byType(RegionSettingsPage)),
    );
    expect(
      container.read(savedRegionProvider).valueOrNull?.stateId,
      'lakeshire',
    );
  });

  testWidgets('reopening after unsaved changes shows a fresh screen', (
    tester,
  ) async {
    final store = _Store(stateId: 'eastmarch');
    await _pump(
      tester,
      store,
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => const RegionSettingsPage(),
              ),
            ),
            child: const Text('open'),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await _notifier(tester).selectState('lakeshire');
    await tester.pumpAndSettle();
    await tester.pageBack();
    await tester.pumpAndSettle();

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    expect(find.byType(RegionSettingsPage), findsOneWidget);
    expect(find.text('Saved'), findsNothing);
    final editor = ProviderScope.containerOf(
      tester.element(find.byType(RegionSettingsPage)),
    ).read(regionSettingsProvider);
    expect(editor.stateId, 'eastmarch');
    expect(editor.dirty, isFalse);
    expect(store.saves, 0);
  });

  testWidgets('location errors are shown as a closable SnackBar', (
    tester,
  ) async {
    await _pump(
      tester,
      _Store(stateId: 'lakeshire'),
      home: const RegionSettingsPage(),
    );

    await tester.tap(find.text('Detect my location'));
    await tester.pumpAndSettle();

    final snackBar = tester.widget<SnackBar>(find.byType(SnackBar));
    expect(snackBar.showCloseIcon, isTrue);
    expect(snackBar.duration, greaterThan(const Duration(seconds: 4)));
    expect(find.textContaining('No access to location'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.close).last);
    await tester.pumpAndSettle();
    expect(find.byType(SnackBar), findsNothing);
  });

  testWidgets('travel switch is above the map and the map fills free space', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await _pump(
      tester,
      _Store(stateId: 'lakeshire'),
      home: const RegionSettingsPage(),
    );

    final switchTop = tester
        .getTopLeft(find.byKey(const Key('region-follow-switch')))
        .dy;
    final map = find.byKey(const Key('region-map'));
    expect(switchTop, lessThan(tester.getTopLeft(map).dy));
    expect(tester.getSize(map).height, greaterThan(regionMapMinHeight));
    final saveTop = tester
        .getTopLeft(find.byKey(const Key('save-settings')))
        .dy;
    expect(tester.getBottomLeft(map).dy, lessThanOrEqualTo(saveTop));
  });

  testWidgets('stopped travel mode offers resume and the resilience step', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(400, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await _pump(
      tester,
      _Store(stateId: 'lakeshire', locationMode: 'FOLLOW_LOCATION'),
      home: const RegionSettingsPage(),
    );

    expect(find.text('Travel mode paused'), findsOneWidget);
    expect(find.text('Resume'), findsOneWidget);
    expect(find.text('Keep travel mode running'), findsOneWidget);
    expect(find.byKey(const Key('region-follow-hint')), findsOneWidget);
    expect(find.byTooltip('Clear'), findsNothing);
  });
}

Future<void> _pump(
  WidgetTester tester,
  _Store store, {
  required Widget home,
}) async {
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        settingsCoordinatorProvider.overrideWithValue(store.coordinator()),
        regionLocatorProvider.overrideWithValue(_DeniedLocation()),
        travelServiceControlProvider.overrideWithValue(_DeniedLocation()),
        deviceSettingsProvider.overrideWithValue(_DeniedLocation()),
        savedRegionProvider.overrideWith(() => _StoreRegion(store)),
      ],
      child: MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: home,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

RegionSettingsNotifier _notifier(WidgetTester tester) {
  return ProviderScope.containerOf(
    tester.element(find.byType(RegionSettingsPage)),
  ).read(regionSettingsProvider.notifier);
}

class _StoreRegion extends SavedRegionNotifier {
  _StoreRegion(this.store);

  final _Store store;

  @override
  Future<SavedRegion> build() async => store.region;

  @override
  Future<void> reload() async {
    state = AsyncData(store.region);
  }
}

class _Store {
  _Store({String? stateId, this.locationMode})
    : region = SavedRegion(stateId: stateId);

  final String? locationMode;

  SavedRegion region;
  var saves = 0;

  SettingsCoordinator coordinator() {
    return SettingsCoordinator(
      readRegion: () async => SavedRegion(
        stateId: region.stateId,
        communityId: region.communityId,
        locationMode: locationModeFromString(locationMode),
      ),
      readInstallationId: () async => 'install-1',
      saveInstallationId: (_) async {},
      saveRegion:
          ({communityId, stateId, locationMode, clearCommunity = false}) async {
            saves += 1;
            region = SavedRegion(
              stateId: stateId,
              communityId: clearCommunity ? null : communityId,
            );
          },
      loadStates: ({required bool forceRefresh}) async {
        return const RegionCatalog(
          version: '1',
          items: [
            AdminRegion(id: 'lakeshire', name: 'Lakeshire', type: 'STATE'),
            AdminRegion(id: 'eastmarch', name: 'Eastmarch', type: 'STATE'),
          ],
        );
      },
      loadCommunities: (stateId, {required bool forceRefresh}) async {
        return const RegionCatalog(version: '1', items: []);
      },
      saveInstallationLocation:
          ({
            installationId,
            communityId,
            required String stateId,
            required LocationMode locationMode,
          }) async {
            return installationId ?? 'install-1';
          },
      loadCatalog: () async => const [],
      loadPreferences: (_) async => NotificationPreferences.empty,
      savePreferences: (_, __) async {},
    );
  }
}

class _DeniedLocation
    implements RegionLocator, TravelServiceControl, DeviceSettings {
  @override
  Future<RegionPermissionState> ensurePrecisePermission() async =>
      RegionPermissionState.denied;

  @override
  Future<RegionFixSample?> takeOneShot({required bool precise}) async => null;

  @override
  Future<TravelServiceState> readState() async => TravelServiceState.stopped;

  @override
  Future<TravelServiceState> start({required bool precise}) async =>
      TravelServiceState.stopped;

  @override
  Future<TravelServiceState> stop() async => TravelServiceState.stopped;

  @override
  Future<bool> openBatterySettings() async => false;

  @override
  Future<bool> openAppSettings() async => false;

  @override
  Future<void> requestNotificationPermission() async {}

  @override
  Stream<void> get regionChanges => const Stream.empty();
}
