import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/presentation/map_palette.dart';
import 'package:ebalumba_front/features/map/presentation/region_map.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_fill.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_test/flutter_test.dart';

AdminRegion _region(String id) {
  return AdminRegion(id: id, name: id, type: 'community');
}

void main() {
  test('same territory ignores a new list with the same region ids', () {
    expect(
      sameMapTerritory(
        [_region('a'), _region('b')],
        [_region('a'), _region('b')],
      ),
      isTrue,
    );
  });

  test('territory changes when region ids change', () {
    expect(
      sameMapTerritory([_region('a'), _region('b')], [_region('c')]),
      isFalse,
    );
  });

  test('refits when the selected territory id changes', () {
    final states = [_region('lakeshire'), _region('northfield')];
    expect(
      shouldRefitMap(
        previousTerritoryId: 'lakeshire',
        nextTerritoryId: 'northfield',
        previousRegions: states,
        nextRegions: states,
      ),
      isTrue,
    );
  });

  test('does not refit when communities appear under the same state', () {
    expect(
      shouldRefitMap(
        previousTerritoryId: 'lakeshire',
        nextTerritoryId: 'lakeshire',
        previousRegions: [_region('lakeshire')],
        nextRegions: [_region('lakeshire'), _region('riverton')],
      ),
      isFalse,
    );
  });

  test('does not refit when state outlines stay and territory is the same', () {
    final states = [_region('lakeshire'), _region('northfield')];
    expect(
      shouldRefitMap(
        previousTerritoryId: 'lakeshire',
        nextTerritoryId: 'lakeshire',
        previousRegions: states,
        nextRegions: List<AdminRegion>.from(states),
      ),
      isFalse,
    );
  });

  test('home outlines stay empty without an official alert', () {
    expect(regionPolygonFill(fillUnalerted: false), isNull);
  });

  test('selected state communities keep the default blue fill', () {
    expect(regionPolygonFill(fillUnalerted: true), const Color(0x552E86C1));
    expect(
      regionPolygonFill(selected: true, fillUnalerted: true),
      const Color(0xAA2E86C1),
    );
  });

  test('official alert still fills a region when outlines are off', () {
    const alert = OfficialAlertFill(
      regionId: '16',
      alertType: 'STORM',
      color: '#FF6B6B',
      active: true,
      alertLevel: 'YELLOW',
    );
    expect(
      regionPolygonFill(alert: alert, fillUnalerted: false),
      const Color(0xFFF4D03F).withValues(alpha: 0.48),
    );
  });

  test(
    'community skips default blue when the parent state has official fill',
    () {
      const stateAlert = OfficialAlertFill(
        regionId: '16',
        alertType: 'STORM',
        color: '#FF6B6B',
        active: true,
        alertLevel: 'RED',
      );
      expect(
        regionPolygonFill(parentAlert: stateAlert, fillUnalerted: true),
        isNull,
      );
    },
  );

  test('community keeps its own official fill over a parent state alert', () {
    const stateAlert = OfficialAlertFill(
      regionId: '16',
      alertType: 'STORM',
      color: '#FF6B6B',
      active: true,
      alertLevel: 'YELLOW',
    );
    const communityAlert = OfficialAlertFill(
      regionId: '951',
      alertType: 'STORM',
      color: '#FF6B6B',
      active: true,
      alertLevel: 'RED',
    );
    expect(
      regionPolygonFill(
        alert: communityAlert,
        parentAlert: stateAlert,
        fillUnalerted: true,
      ),
      const Color(0xFFFF6B6B).withValues(alpha: 0.48),
    );
  });

  test('Home and Settings share the same territory map layer', () {
    final states = [
      const AdminRegion(id: 'state-16', name: 'Eastmarch', type: 'STATE'),
    ];
    final communities = [
      const AdminRegion(
        id: 'c1',
        name: 'Riverton',
        type: 'COMMUNITY',
        parentId: 'state-16',
      ),
    ];
    final homeRegions = territoryMapRegions(
      states: states,
      communities: communities,
    );
    final settingsRegions = territoryMapRegions(
      states: states,
      communities: communities,
    );
    expect(homeRegions.map((region) => region.id), ['state-16', 'c1']);
    expect(
      settingsRegions.map((region) => region.id),
      homeRegions.map((region) => region.id),
    );
    expect(territoryUnalertedFillIds(communities), {'c1'});
    expect(territoryUnalertedFillIds(const []), isEmpty);
  });

  test(
    'skips state overview tint when that state communities are on the map',
    () {
      final selected = const AdminRegion(
        id: 'state-16',
        name: 'Eastmarch',
        type: 'STATE',
      );
      final other = const AdminRegion(
        id: 'state-18',
        name: 'Lakeshire',
        type: 'STATE',
      );
      final regions = territoryMapRegions(
        states: [selected, other],
        communities: [
          const AdminRegion(
            id: 'c1',
            name: 'Riverton',
            type: 'COMMUNITY',
            parentId: 'state-16',
          ),
        ],
      );
      expect(
        includeOverviewStateFill(region: selected, mapRegions: regions),
        isFalse,
      );
      expect(
        includeOverviewStateFill(region: other, mapRegions: regions),
        isTrue,
      );
    },
  );

  test(
    'keeps state overview tint when picking a state without communities',
    () {
      final stateRegion = const AdminRegion(
        id: 'state-16',
        name: 'Eastmarch',
        type: 'STATE',
      );
      expect(
        includeOverviewStateFill(
          region: stateRegion,
          mapRegions: [stateRegion],
        ),
        isTrue,
      );
    },
  );

  test('the country outline is neutral land under the regions', () {
    final palette = MapPalette.fromScheme(
      ColorScheme.fromSeed(seedColor: Colors.teal),
    );
    final polygons = countryOutlinePolygons(_square(-26, 44), palette);
    expect(polygons, hasLength(1));
    expect(polygons.single.color, palette.land);
    expect(polygons.single.borderColor, palette.coastline);
  });

  test('map palette follows the theme brightness', () {
    final light = MapPalette.fromScheme(
      ColorScheme.fromSeed(seedColor: Colors.teal),
    );
    final dark = MapPalette.fromScheme(
      ColorScheme.fromSeed(seedColor: Colors.teal, brightness: Brightness.dark),
    );
    expect(
      light.background.computeLuminance(),
      greaterThan(dark.background.computeLuminance()),
    );
    expect(
      light.label.computeLuminance(),
      lessThan(dark.label.computeLuminance()),
    );
  });

  testWidgets('RegionMap draws the outline layer below the region layer', (
    tester,
  ) async {
    final region = AdminRegion(
      id: 'LAKESHIRE',
      name: 'Lakeshire',
      type: 'STATE',
      geometry: _square(-25.5, 44.5),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          width: 400,
          height: 300,
          child: RegionMap(regions: [region], countryOutline: _square(-27, 43)),
        ),
      ),
    );
    await tester.pump();

    final layers = tester
        .widgetList<PolygonLayer>(find.byType(PolygonLayer))
        .toList();
    expect(layers, hasLength(2));
    expect(
      layers.first.polygons.single.color,
      MapPalette.of(tester.element(find.byType(RegionMap))).land,
    );
    expect(layers.last.polygons.single.color, isNull);
    expect(find.byType(TileLayer), findsNothing);
  });
}

GeoJsonPolygonGeometry _square(double lon, double lat) {
  return GeoJsonPolygonGeometry.tryParse({
    'type': 'Polygon',
    'coordinates': [
      [
        [lon, lat],
        [lon + 3, lat],
        [lon + 3, lat + 3],
        [lon, lat + 3],
        [lon, lat],
      ],
    ],
  })!;
}
