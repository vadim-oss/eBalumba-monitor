import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('reads a catalogue row of GET /catalog/threat-types', () {
    final config = ThreatTypeConfig.fromJson({
      'id': 'STORM_TORNADO',
      'code': 'STORM_TORNADO',
      'parent': 'STORM',
      'displayName': 'Tornado',
      'speechLabel': 'tornado',
      'icon': 'tornado',
      'mapColor': '#16A085',
      'defaultSound': 'hazard_storm',
      'defaultTtlMinutes': 45,
      'severity': 88,
    });

    expect(config.id, 'STORM_TORNADO');
    expect(config.displayName, 'Tornado');
    expect(config.speechLabel, 'tornado');
    expect(config.icon, 'tornado');
    expect(config.severity, 88);
  });

  test('falls back to the type id for a row without labels', () {
    final config = ThreatTypeConfig.fromJson({'id': 'STORM', 'parent': null});

    expect(config.id, 'STORM');
    expect(config.displayName, 'STORM');
    expect(config.speechLabel, '');
    expect(config.severity, 0);
  });

  test(
    'names a type the catalogue lacks with the fallback, not the API name',
    () {
      final catalog = [
        ThreatTypeConfig.fromJson({
          'id': threatTypeApiName(ThreatType.values.first),
          'displayName': 'Listed',
          'speechLabel': 'listed',
        }),
      ];
      final missing = ThreatType.values[1];

      expect(threatTypeLabel(catalog, missing, fallback: 'Hazard'), 'Hazard');
      expect(
        threatTypeSpeechLabel(catalog, missing, fallback: 'Hazard'),
        'Hazard',
      );
      expect(threatTypeLabel(const [], missing, fallback: 'Hazard'), 'Hazard');
      expect(
        threatTypeLabel(catalog, ThreatType.values.first, fallback: 'Hazard'),
        'Listed',
      );
      expect(
        threatTypeSpeechLabel(
          catalog,
          ThreatType.values.first,
          fallback: 'Hazard',
        ),
        'listed',
      );
    },
  );
}
