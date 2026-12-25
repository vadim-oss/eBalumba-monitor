import 'dart:convert';

import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/backend_seed.dart';

void main() {
  test('catalogue icon names map to Material icons', () {
    expect(threatIconNamed('tornado'), Icons.tornado);
    expect(threatIconNamed('flood'), Icons.flood);
    expect(
      threatIconNamed('local_fire_department'),
      Icons.local_fire_department,
    );
    expect(threatIconNamed(' Thunderstorm '), Icons.thunderstorm);
  });

  test('unknown or missing names fall back to one neutral icon', () {
    expect(threatIconNamed('unknown'), fallbackThreatIcon);
    expect(threatIconNamed('no_such_icon'), fallbackThreatIcon);
    expect(threatIconNamed(''), fallbackThreatIcon);
    expect(threatIconNamed(null), fallbackThreatIcon);
  });

  test('every icon of the backend threat-type seed has a glyph', () {
    final rows =
        jsonDecode(readBackendSeed('threat-types.json')) as List<dynamic>;
    final names = {
      for (final row in rows) (row as Map<String, dynamic>)['icon'] as String,
    };
    expect(names, isNotEmpty);
    for (final name in names) {
      expect(threatMaterialIcons.containsKey(name), isTrue, reason: name);
    }
  });

  test('official alert types and information events have icons', () {
    expect(
      threatIconNamed(officialAlertIconName('SEVERE_WEATHER')),
      Icons.thunderstorm,
    );
    expect(threatIconNamed(officialAlertIconName('flood')), Icons.flood);
    expect(
      threatIconNamed(officialAlertIconName('UNKNOWN')),
      Icons.warning_amber,
    );
    expect(threatIconNamed(infoIconName), Icons.info_outline);
  });

  testWidgets('ThreatIcon.forEvent renders the icon the event carries', (
    tester,
  ) async {
    final event = ThreatEvent(
      id: 'e1',
      version: 1,
      threatType: ThreatType.wildfire,
      status: ThreatStatus.active,
      title: 'Wildfire',
      icon: 'local_fire_department',
      color: '#E67E22',
      speechLabel: 'wildfire',
      regionName: 'Highmoor',
      lastEvidenceAt: DateTime.utc(2026, 10, 8),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: ThreatIcon.forEvent(event, color: Colors.orange, size: 30),
      ),
    );
    final icon = tester.widget<Icon>(find.byType(Icon));
    expect(icon.icon, Icons.local_fire_department);
    expect(icon.size, 30);
    expect(icon.color, Colors.orange);
  });
}
