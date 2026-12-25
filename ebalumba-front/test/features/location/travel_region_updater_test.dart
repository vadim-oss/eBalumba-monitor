import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/application/travel_region_updater.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/location/domain/local_territory_resolver.dart';
import 'package:ebalumba_front/features/location/domain/travel_location_policy.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/l10n.dart';

void main() {
  test('publishes a new community after consistent fixes, once', () async {
    final harness = _Harness(
      saved: const TravelRegionIds(stateId: 'lakeshire'),
    );

    for (var i = 0; i < 3; i++) {
      await harness.fix(48.5, -20.0);
    }
    expect(harness.published, [('eastmarch', 'ashford')]);

    for (var i = 0; i < 3; i++) {
      harness.advance(const Duration(minutes: 3));
      await harness.fix(48.5, -20.0);
    }
    expect(harness.published, hasLength(1));
    expect(harness.lastUpdates, hasLength(6));
  });

  test(
    'an injected policy with one required fix publishes the first fix',
    () async {
      final harness = _Harness(
        saved: const TravelRegionIds(stateId: 'lakeshire'),
        policyFor: ({required bool precise}) => const TravelLocationPolicy(
          requiredConsistentFixes: 1,
          minInterval: Duration(seconds: 15),
        ),
      );

      final outcome = await harness.fix(48.5, -20.0);

      expect(outcome.published, isTrue);
      expect(harness.published, [('eastmarch', 'ashford')]);
    },
  );

  test('does not publish from fewer fixes than the policy needs', () async {
    final harness = _Harness(
      saved: const TravelRegionIds(stateId: 'lakeshire'),
    );

    await harness.fix(48.5, -20.0);
    final outcome = await harness.fix(48.5, -20.0);

    expect(harness.published, isEmpty);
    expect(outcome.territory?.communityId, 'ashford');
    expect(outcome.published, isFalse);
  });

  test(
    'approximate fixes are accepted with a wider accuracy threshold',
    () async {
      final harness = _Harness(
        saved: const TravelRegionIds(stateId: 'lakeshire'),
      );

      for (var i = 0; i < 3; i++) {
        await harness.fix(48.5, -20.0, accuracy: 3000, precise: false);
      }

      expect(harness.published, [('eastmarch', 'ashford')]);
    },
  );

  test(
    'a precise-mode fix with poor accuracy is ignored before lookup',
    () async {
      final harness = _Harness(
        saved: const TravelRegionIds(stateId: 'lakeshire'),
      );

      final outcome = await harness.fix(48.5, -20.0, accuracy: 3000);

      expect(outcome.territory, isNull);
      expect(harness.statesLoads, 0);
      expect(harness.lastUpdates, isEmpty);
    },
  );

  test('reuses the loaded catalogues until the TTL has passed', () async {
    final harness = _Harness(
      saved: const TravelRegionIds(stateId: 'lakeshire'),
    );

    await harness.fix(48.5, -20.0);
    harness.advance(const Duration(minutes: 3));
    await harness.fix(48.5, -20.0);
    expect(harness.statesLoads, 1);
    expect(harness.communitiesLoads, 1);

    harness.advance(const Duration(hours: 6));
    await harness.fix(48.5, -20.0);
    expect(harness.statesLoads, 2);
    expect(harness.communitiesLoads, 2);
  });

  test('the same region as saved is not sent again', () async {
    final harness = _Harness(
      saved: const TravelRegionIds(
        stateId: 'eastmarch',
        communityId: 'ashford',
      ),
    );

    for (var i = 0; i < 4; i++) {
      await harness.fix(48.5, -20.0);
    }

    expect(harness.published, isEmpty);
  });

  test('stop by user saves MANUAL for the saved region', () async {
    final harness = _Harness(
      saved: const TravelRegionIds(
        stateId: 'eastmarch',
        communityId: 'ashford',
      ),
    );

    await harness.updater.stopByUser();

    expect(harness.manual, [('eastmarch', 'ashford')]);
    expect(harness.published, isEmpty);
  });

  test('notification label has time and place', () {
    final label = travelNotificationLabel(
      testL10n,
      const ResolvedTerritory(
        stateId: 'eastmarch',
        stateName: 'Eastmarch',
        communityId: 'ashford',
        communityName: 'Ashford',
      ),
      DateTime(2026, 9, 30, 9, 5),
    );

    expect(label, 'Updated at 09:05 · Eastmarch · Ashford');
  });
}

class _Harness {
  _Harness({
    required this._saved,
    TravelLocationPolicy Function({required bool precise}) policyFor =
        TravelLocationPolicy.forPrecision,
  }) {
    updater = TravelRegionUpdater(
      policyFor: policyFor,
      loadStates: () async {
        statesLoads += 1;
        return [
          _box('lakeshire', 'Lakeshire', -26, -24, 45, 47),
          _box('eastmarch', 'Eastmarch', -21, -19, 48, 49),
        ];
      },
      loadCommunities: (stateId) async {
        communitiesLoads += 1;
        return stateId == 'eastmarch'
            ? [_box('ashford', 'Ashford', -20.5, -19.5, 48.2, 48.8)]
            : const [];
      },
      readSaved: () async => _saved,
      publishFollow: (stateId, communityId) async {
        published.add((stateId, communityId));
        _saved = TravelRegionIds(stateId: stateId, communityId: communityId);
      },
      saveManual: (stateId, communityId) async {
        manual.add((stateId, communityId));
      },
      saveLastUpdate: (at) async => lastUpdates.add(at),
      now: () => _now,
    );
  }

  TravelRegionIds _saved;
  DateTime _now = DateTime(2026, 9, 30, 12);
  late final TravelRegionUpdater updater;
  final published = <(String, String?)>[];
  final manual = <(String, String?)>[];
  final lastUpdates = <DateTime>[];
  var statesLoads = 0;
  var communitiesLoads = 0;

  void advance(Duration by) => _now = _now.add(by);

  Future<TravelFixOutcome> fix(
    double latitude,
    double longitude, {
    double accuracy = 30,
    bool precise = true,
  }) {
    return updater.onFix(
      latitude: latitude,
      longitude: longitude,
      accuracyMeters: accuracy,
      precise: precise,
    );
  }
}

AdminRegion _box(
  String id,
  String name,
  double west,
  double east,
  double south,
  double north,
) {
  return AdminRegion(
    id: id,
    name: name,
    type: 'STATE',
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
