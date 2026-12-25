import 'dart:async';

import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/features/location/application/location_providers.dart';
import 'package:ebalumba_front/features/location/domain/travel_service_control.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/recording_api_client.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'currentThreatsProvider sends stateId and communityId together',
    () async {
      SharedPreferences.setMockInitialValues({
        'state_id': 'state-1',
        'current_community_id': 'community-1',
      });

      final api = RecordingApiClient();
      final container = ProviderContainer(
        overrides: [apiClientProvider.overrideWithValue(api)],
      );
      addTearDown(container.dispose);

      await container.read(currentThreatsProvider.future);

      expect(api.lastPath, '/threats/current');
      expect(api.lastQuery, containsPair('communityId', 'community-1'));
      expect(api.lastQuery, containsPair('stateId', 'state-1'));
    },
  );

  test(
    'currentInfoProvider sends stateId and communityId to GET /info/current',
    () async {
      SharedPreferences.setMockInitialValues({
        'state_id': 'state-1',
        'current_community_id': 'community-1',
      });

      final api = RecordingApiClient();
      final container = ProviderContainer(
        overrides: [apiClientProvider.overrideWithValue(api)],
      );
      addTearDown(container.dispose);

      await container.read(currentInfoProvider.future);

      expect(api.lastPath, '/info/current');
      expect(api.lastQuery, containsPair('communityId', 'community-1'));
      expect(api.lastQuery, containsPair('stateId', 'state-1'));
    },
  );

  test(
    'threats and info are refetched when the saved region changes',
    () async {
      SharedPreferences.setMockInitialValues({
        'state_id': 'northfield',
        'current_community_id': 'northgate',
      });

      final api = RecordingApiClient();
      final container = ProviderContainer(
        overrides: [apiClientProvider.overrideWithValue(api)],
      );
      addTearDown(container.dispose);
      container.listen(currentThreatsProvider, (_, __) {});
      container.listen(currentInfoProvider, (_, __) {});

      await container.read(currentThreatsProvider.future);
      await container.read(currentInfoProvider.future);
      expect(
        api.queries['/threats/current'],
        containsPair('stateId', 'northfield'),
      );

      await container
          .read(settingsStoreProvider)
          .saveRegion(stateId: 'lakeshire', communityId: 'lakeshire-harbour');
      await container.read(savedRegionProvider.notifier).reload();
      await container.read(currentThreatsProvider.future);
      await container.read(currentInfoProvider.future);

      expect(
        api.queries['/threats/current'],
        containsPair('stateId', 'lakeshire'),
      );
      expect(
        api.queries['/threats/current'],
        containsPair('communityId', 'lakeshire-harbour'),
      );
      expect(
        api.queries['/info/current'],
        containsPair('stateId', 'lakeshire'),
      );
    },
  );

  test(
    'a region saved by travel mode in the background reaches open screens',
    () async {
      SharedPreferences.setMockInitialValues({'state_id': 'eastmarch'});
      final api = RecordingApiClient();
      final travel = _EventsOnlyTravelService();
      final container = ProviderContainer(
        overrides: [
          apiClientProvider.overrideWithValue(api),
          travelServiceControlProvider.overrideWithValue(travel),
        ],
      );
      addTearDown(container.dispose);
      addTearDown(travel.changes.close);
      container.listen(currentThreatsProvider, (_, __) {});

      await container.read(currentThreatsProvider.future);
      expect(
        api.queries['/threats/current'],
        containsPair('stateId', 'eastmarch'),
      );

      // The background engine writes the store, then the service signals.
      await container
          .read(settingsStoreProvider)
          .saveRegion(stateId: 'lakeshire');
      travel.changes.add(null);
      await pumpEventQueue();
      await container.read(currentThreatsProvider.future);

      expect(
        api.queries['/threats/current'],
        containsPair('stateId', 'lakeshire'),
      );
    },
  );
}

class _EventsOnlyTravelService implements TravelServiceControl {
  final changes = StreamController<void>.broadcast();

  @override
  Stream<void> get regionChanges => changes.stream;

  @override
  Future<TravelServiceState> readState() async => TravelServiceState.stopped;

  @override
  Future<TravelServiceState> start({required bool precise}) async =>
      TravelServiceState.stopped;

  @override
  Future<TravelServiceState> stop() async => TravelServiceState.stopped;
}
