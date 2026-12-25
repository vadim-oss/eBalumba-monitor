import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_relevance.dart';
import 'package:flutter_test/flutter_test.dart';

/// Mirrors backend `OFFICIAL_ALERT_TYPE_PRIORITY` / catalog.priority.
const testOfficialCatalog = <String, OfficialAlertCatalogItem>{
  'RADIATION': OfficialAlertCatalogItem(
    type: 'RADIATION',
    color: '#F1C40F',
    label: 'Radiation warning',
    priority: 0,
  ),
  'HAZMAT': OfficialAlertCatalogItem(
    type: 'HAZMAT',
    color: '#8E44AD',
    label: 'Hazardous materials warning',
    priority: 1,
  ),
  'SEVERE_WEATHER': OfficialAlertCatalogItem(
    type: 'SEVERE_WEATHER',
    color: '#FF6B6B',
    label: 'Severe weather warning',
    priority: 2,
  ),
  'FLOOD': OfficialAlertCatalogItem(
    type: 'FLOOD',
    color: '#2E86DE',
    label: 'Flood warning',
    priority: 3,
  ),
  'WILDFIRE': OfficialAlertCatalogItem(
    type: 'WILDFIRE',
    color: '#D35400',
    label: 'Wildfire warning',
    priority: 4,
  ),
  'INFO': OfficialAlertCatalogItem(
    type: 'INFO',
    color: '#95A5A6',
    label: 'Information notice',
    priority: 5,
  ),
  'CUSTOM': OfficialAlertCatalogItem(
    type: 'CUSTOM',
    color: '#9B59B6',
    label: 'Other alert',
    priority: 6,
  ),
  'UNKNOWN': OfficialAlertCatalogItem(
    type: 'UNKNOWN',
    color: '#000000',
    label: 'Unknown alert type',
    priority: 7,
  ),
};

AdminRegion _region({required String id, String name = 'Test'}) {
  return AdminRegion(id: id, name: name, type: 'community');
}

void main() {
  group('parseOfficialAlertCatalog', () {
    test('parses priority color and label from API payload', () {
      final catalog = parseOfficialAlertCatalog([
        {
          'type': 'SEVERE_WEATHER',
          'color': '#FF6B6B',
          'label': 'Severe weather warning',
          'priority': 2,
        },
      ]);
      expect(catalog['SEVERE_WEATHER']?.priority, 2);
      expect(catalog['SEVERE_WEATHER']?.color, '#FF6B6B');
      expect(catalog['SEVERE_WEATHER']?.label, 'Severe weather warning');
    });
  });

  group('highestPriorityOfficialFill', () {
    test('prefers higher priority when state and community both paint', () {
      const stateWeather = OfficialAlertFill(
        regionId: '9',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        paintTargetRegionIds: ['9', '2001'],
      );
      const communityFlood = OfficialAlertFill(
        regionId: '2001',
        alertType: 'FLOOD',
        color: '#2E86DE',
        active: true,
        paintTargetRegionIds: ['2001'],
      );

      expect(
        highestPriorityOfficialFill(
          [communityFlood, stateWeather],
          '2001',
          catalog: testOfficialCatalog,
        )?.alertType,
        'SEVERE_WEATHER',
      );
      expect(
        highestPriorityOfficialFill(
          [stateWeather, communityFlood],
          '2001',
          catalog: testOfficialCatalog,
        )?.alertType,
        'SEVERE_WEATHER',
      );
    });

    test('keeps the higher-priority type even when another fill is Red', () {
      const yellowRadiation = OfficialAlertFill(
        regionId: '9',
        alertType: 'RADIATION',
        color: '#F1C40F',
        active: true,
        alertLevel: officialAlertLevelYellow,
        paintTargetRegionIds: ['9', '2001'],
      );
      const redInfo = OfficialAlertFill(
        regionId: '2001',
        alertType: 'INFO',
        color: '#95A5A6',
        active: true,
        alertLevel: officialAlertLevelRed,
        paintTargetRegionIds: ['2001'],
      );

      for (final order in [
        [yellowRadiation, redInfo],
        [redInfo, yellowRadiation],
      ]) {
        final best = highestPriorityOfficialFill(
          order,
          '2001',
          catalog: testOfficialCatalog,
        );
        expect(best?.alertType, 'RADIATION');
        // Yellow RADIATION paints yellow, not the blue RADIATION colour.
        expect(best?.fillColorHex, officialAlertYellowHex);
      }
    });

    test('breaks ties between equal types by level', () {
      const yellowWeather = OfficialAlertFill(
        regionId: '9',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        alertLevel: officialAlertLevelYellow,
        paintTargetRegionIds: ['9', '2001'],
      );
      const redWeather = OfficialAlertFill(
        regionId: '2001',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        alertLevel: officialAlertLevelRed,
        paintTargetRegionIds: ['2001'],
      );

      for (final order in [
        [yellowWeather, redWeather],
        [redWeather, yellowWeather],
      ]) {
        final best = highestPriorityOfficialFill(
          order,
          '2001',
          catalog: testOfficialCatalog,
        );
        expect(best?.regionId, '2001');
        expect(best?.fillColorHex, '#FF6B6B');
      }
    });

    test('ignores inactive fills', () {
      const inactive = OfficialAlertFill(
        regionId: '2001',
        alertType: 'RADIATION',
        color: '#F1C40F',
        active: false,
        paintTargetRegionIds: ['2001'],
      );
      const active = OfficialAlertFill(
        regionId: '2001',
        alertType: 'INFO',
        color: '#95A5A6',
        active: true,
        paintTargetRegionIds: ['2001'],
      );
      expect(
        highestPriorityOfficialFill(
          [inactive, active],
          '2001',
          catalog: testOfficialCatalog,
        )?.alertType,
        'INFO',
      );
    });
  });

  group('relevantOfficialAlerts', () {
    final mapRegions = [_region(id: 'c1'), _region(id: 'c2')];

    const stateWide = OfficialAlertFill(
      regionId: 'alert-state',
      alertType: 'SEVERE_WEATHER',
      color: '#FF6B6B',
      active: true,
      paintTargetRegionIds: ['state-1', 'c1', 'c2'],
    );
    const communityOnly = OfficialAlertFill(
      regionId: 'alert-c1',
      alertType: 'FLOOD',
      color: '#2E86DE',
      active: true,
      paintTargetRegionIds: ['c1'],
      activeAlerts: [
        OfficialActiveAlertItem(type: 'FLOOD'),
        OfficialActiveAlertItem(type: 'INFO'),
      ],
    );
    const otherCommunity = OfficialAlertFill(
      regionId: 'alert-c2',
      alertType: 'INFO',
      color: '#95A5A6',
      active: true,
      paintTargetRegionIds: ['c2'],
    );

    test('state-only settings include all alerts painting map regions', () {
      final relevant = relevantOfficialAlerts(
        alerts: [stateWide, communityOnly, otherCommunity],
        mapRegions: mapRegions,
      );
      expect(relevant.map((a) => a.regionId).toSet(), {
        'alert-state',
        'alert-c1',
        'alert-c2',
      });
    });

    test('community settings keep only alerts for that community', () {
      final relevant = relevantOfficialAlerts(
        alerts: [stateWide, communityOnly, otherCommunity],
        mapRegions: mapRegions,
        communityId: 'c1',
      );
      expect(relevant.map((a) => a.regionId).toSet(), {
        'alert-state',
        'alert-c1',
      });
      expect(relevant.any((a) => a.regionId == 'alert-c2'), isFalse);
    });

    test(
      'inherited State alert covers a community through its coverage entry',
      () {
        final unmatched = _region(id: 'c-unmatched');
        const stateWeather = OfficialAlertFill(
          regionId: 'alert-eastmarch',
          alertType: 'SEVERE_WEATHER',
          color: '#FF6B6B',
          active: true,
          paintTargetRegionIds: ['state-16', 'c-unmatched'],
          coverage: [
            OfficialAlertCoverage(
              regionId: 'c-unmatched',
              mode: OfficialAlertCoverageMode.inheritedState,
            ),
          ],
          activeAlerts: [OfficialActiveAlertItem(type: 'SEVERE_WEATHER')],
        );

        final relevant = relevantOfficialAlerts(
          alerts: [stateWeather],
          mapRegions: [unmatched],
          communityId: unmatched.id,
        );
        expect(relevant, [stateWeather]);
        expect(
          officialAlertStripTypes(relevant, catalog: testOfficialCatalog),
          ['SEVERE_WEATHER'],
        );
        expect(relevant, isNotEmpty);
      },
    );

    test(
      'keeps concurrent State Red and district Yellow for one community',
      () {
        const stateRed = OfficialAlertFill(
          regionId: 'alert-state-red',
          alertType: 'SEVERE_WEATHER',
          color: '#FF6B6B',
          active: true,
          alertLevel: officialAlertLevelRed,
          paintTargetRegionIds: ['c1'],
          coverage: [
            OfficialAlertCoverage(
              regionId: 'c1',
              mode: OfficialAlertCoverageMode.inheritedState,
            ),
          ],
          activeAlerts: [OfficialActiveAlertItem(type: 'SEVERE_WEATHER')],
        );
        const districtYellow = OfficialAlertFill(
          regionId: 'alert-district-yellow',
          alertType: 'FLOOD',
          color: '#2E86DE',
          active: true,
          alertLevel: officialAlertLevelYellow,
          paintTargetRegionIds: ['c1'],
          coverage: [
            OfficialAlertCoverage(
              regionId: 'c1',
              mode: OfficialAlertCoverageMode.inheritedDistrict,
            ),
          ],
          activeAlerts: [OfficialActiveAlertItem(type: 'FLOOD')],
        );

        final relevant = relevantOfficialAlerts(
          alerts: [stateRed, districtYellow],
          mapRegions: mapRegions,
          communityId: 'c1',
        );
        expect(relevant.map((a) => a.regionId).toSet(), {
          'alert-state-red',
          'alert-district-yellow',
        });
        expect(
          officialAlertStripTypes(relevant, catalog: testOfficialCatalog),
          ['SEVERE_WEATHER', 'FLOOD'],
        );
      },
    );

    test('a community without an official code of its own resolves the alert '
        'painted on it, every time', () {
      final community = _region(id: 'c-unmatched');
      const alerts = [
        OfficialAlertFill(
          regionId: 'alert-state',
          alertType: 'SEVERE_WEATHER',
          color: '#FF6B6B',
          active: true,
          paintTargetRegionIds: ['state-16', 'c-unmatched'],
        ),
      ];
      final home = relevantOfficialAlerts(
        alerts: alerts,
        mapRegions: [community],
        communityId: community.id,
      );
      final settings = relevantOfficialAlerts(
        alerts: alerts,
        mapRegions: [community],
        communityId: community.id,
      );
      expect(home.map((a) => a.regionId), ['alert-state']);
      expect(home.map((a) => a.regionId), settings.map((a) => a.regionId));
      expect(
        highestPriorityOfficialFill(home, community.id)?.regionId,
        highestPriorityOfficialFill(settings, community.id)?.regionId,
      );
    });

    test('paints the state from a community-level official alert', () {
      const communityWeather = OfficialAlertFill(
        regionId: 'alert-c1',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        paintTargetRegionIds: ['c1', 'state-16'],
        coverage: [
          OfficialAlertCoverage(
            regionId: 'c1',
            mode: OfficialAlertCoverageMode.direct,
          ),
          OfficialAlertCoverage(
            regionId: 'state-16',
            mode: OfficialAlertCoverageMode.overviewState,
          ),
        ],
      );

      expect(
        highestPriorityOfficialFill([communityWeather], 'state-16')?.alertType,
        'SEVERE_WEATHER',
      );
      expect(
        highestPriorityOfficialFill(
          [communityWeather],
          'state-16',
          includeOverviewState: false,
        ),
        isNull,
      );
      expect(communityWeather.paintsRegionId('c1'), isTrue);
      expect(communityWeather.paintsRegionId('c2'), isFalse);
    });

    test('keeps a real state-level fill when overview tint is off', () {
      const stateWeather = OfficialAlertFill(
        regionId: 'alert-state',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        paintTargetRegionIds: ['state-16', 'c1'],
        coverage: [
          OfficialAlertCoverage(
            regionId: 'state-16',
            mode: OfficialAlertCoverageMode.direct,
          ),
          OfficialAlertCoverage(
            regionId: 'c1',
            mode: OfficialAlertCoverageMode.inheritedState,
          ),
        ],
      );

      expect(
        highestPriorityOfficialFill(
          [stateWeather],
          'state-16',
          includeOverviewState: false,
        )?.alertType,
        'SEVERE_WEATHER',
      );
    });
  });

  group('officialAlertStripTypes', () {
    test('returns every concurrent type ordered by priority', () {
      const alert = OfficialAlertFill(
        regionId: '2001',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        activeAlerts: [
          OfficialActiveAlertItem(type: 'INFO'),
          OfficialActiveAlertItem(type: 'SEVERE_WEATHER'),
          OfficialActiveAlertItem(type: 'FLOOD'),
        ],
      );
      expect(officialAlertStripTypes([alert], catalog: testOfficialCatalog), [
        'SEVERE_WEATHER',
        'FLOOD',
        'INFO',
      ]);
    });

    test('includes the single type of a region with one alert', () {
      const alert = OfficialAlertFill(
        regionId: '2001',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
      );
      expect(officialAlertStripTypes([alert], catalog: testOfficialCatalog), [
        'SEVERE_WEATHER',
      ]);
    });

    test('deduplicates types coming from several regions', () {
      const stateWeather = OfficialAlertFill(
        regionId: '9',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
      );
      const communityWeather = OfficialAlertFill(
        regionId: '2001',
        alertType: 'SEVERE_WEATHER',
        color: '#FF6B6B',
        active: true,
        activeAlerts: [
          OfficialActiveAlertItem(type: 'SEVERE_WEATHER'),
          OfficialActiveAlertItem(type: 'WILDFIRE'),
        ],
      );
      expect(
        officialAlertStripTypes([
          stateWeather,
          communityWeather,
        ], catalog: testOfficialCatalog),
        ['SEVERE_WEATHER', 'WILDFIRE'],
      );
    });

    test('skips UNKNOWN placeholders', () {
      const alert = OfficialAlertFill(
        regionId: '2001',
        alertType: 'UNKNOWN',
        color: '#000000',
        active: true,
      );
      expect(
        officialAlertStripTypes([alert], catalog: testOfficialCatalog),
        isEmpty,
      );
    });
  });

  group('officialRelevanceRegions', () {
    final states = [_region(id: 's1'), _region(id: 's2')];
    final communities = [_region(id: 'c1'), _region(id: 'c2')];

    test('a selected community uses the communities of its state', () {
      expect(
        officialRelevanceRegions(
          states: states,
          communities: communities,
          selectedStateId: 's1',
          selectedCommunityId: 'c1',
        ),
        communities,
      );
    });

    test('a selected state uses that state alone', () {
      expect(
        officialRelevanceRegions(
          states: states,
          communities: const [],
          selectedStateId: 's2',
        ).map((region) => region.id),
        ['s2'],
      );
    });

    test('without a selection every state counts', () {
      expect(
        officialRelevanceRegions(states: states, communities: const []),
        states,
      );
    });

    test('the level follows the alert painted on the selected state', () {
      const alerts = [
        OfficialAlertFill(
          regionId: 'alert-s2',
          alertType: 'SEVERE_WEATHER',
          color: '#FF6B6B',
          active: true,
          alertLevel: 'YELLOW',
          paintTargetRegionIds: ['s2'],
        ),
      ];
      expect(
        relevantOfficialLevelFor(
          alerts,
          states: states,
          communities: const [],
          selectedStateId: 's1',
        ),
        isNull,
      );
      expect(
        relevantOfficialLevelFor(
          alerts,
          states: states,
          communities: const [],
          selectedStateId: 's2',
        ),
        isNotNull,
      );
    });
  });
}
