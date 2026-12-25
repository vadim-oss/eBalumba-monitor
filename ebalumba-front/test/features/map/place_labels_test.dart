import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:ebalumba_front/features/map/data/place_labels_catalog.dart';
import 'package:ebalumba_front/features/map/domain/place_label.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  late List<PlaceLabel> catalog;
  late String raw;

  setUpAll(() {
    raw = File(PlaceLabelsCatalog.assetPath).readAsStringSync();
    catalog = parsePlaceLabels(jsonDecode(raw));
  });

  PlaceLabel labelNamed(String name) {
    return catalog.singleWhere((label) => label.name == name);
  }

  test('the bundled catalogue holds the capital and the state centres', () {
    final capital = labelNamed('Arcadia City');
    expect(capital.adminLevel, 0);
    expect(
      [
        'Northgate',
        'Oakridge',
        'Havenford',
        'Port Aldin',
        'Lakeshire Harbour',
        'Highcrag',
      ].map((name) => labelNamed(name).adminLevel),
      everyElement(1),
    );
    for (final label in catalog) {
      expect(label.longitude, inInclusiveRange(-30, -20));
      expect(label.latitude, inInclusiveRange(40, 48));
    }
  });

  test('the bundled JSON is a list of [name, lon, lat, level] tuples', () {
    final decoded = jsonDecode(raw);
    expect(decoded, isA<List<dynamic>>());
    for (final item in decoded as List) {
      expect(item, isA<List<dynamic>>());
      expect(item, hasLength(4));
    }
  });

  test('rejects malformed tuples and skips blank names', () {
    expect(() => parsePlaceLabels({'name': 'x'}), throwsFormatException);
    expect(
      () => parsePlaceLabels([
        ['Riverton', -24.1],
      ]),
      throwsFormatException,
    );
    expect(
      () => parsePlaceLabels([
        ['Riverton', '-24.1', 45.0, 2],
      ]),
      throwsFormatException,
    );
    expect(
      parsePlaceLabels([
        ['  ', -24.1, 45.0, 2],
        [' Riverton ', -24.1, 45.0, 2],
      ]).single.name,
      'Riverton',
    );
  });

  test('zoom 5 keeps only admin levels 0-1', () {
    final visible = labelsVisibleAtZoom(catalog: catalog, zoom: 5);
    expect(visible.every((label) => label.adminLevel <= 1), isTrue);
    expect(visible.any((label) => label.name == 'Arcadia City'), isTrue);
    expect(visible.any((label) => label.name == 'Frostvale'), isFalse);
    expect(
      labelsVisibleAtZoom(
        catalog: catalog,
        zoom: 7,
      ).any((label) => label.name == 'Frostvale'),
      isTrue,
    );
  });

  test('major cities win overlapping screen-space declutter', () {
    const harbour = PlaceLabel(
      name: 'Lakeshire Harbour',
      longitude: -25.09,
      latitude: 44.99,
      adminLevel: 1,
    );
    const nearby = PlaceLabel(
      name: 'Mirrorlake',
      longitude: -24.99,
      latitude: 44.13,
      adminLevel: 2,
    );
    final selected = declutterPlaceLabels(
      candidates: [nearby, harbour],
      boundsOf: (_) => const Rect.fromLTWH(0, 0, 40, 16),
    );
    expect(selected, [harbour]);
  });
}
