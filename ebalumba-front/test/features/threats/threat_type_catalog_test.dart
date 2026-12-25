import 'dart:convert';

import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/backend_seed.dart';

void main() {
  test('every hazard type of the backend seed has its own ThreatType', () {
    final rows = jsonDecode(readBackendSeed('threat-types.json')) as List;
    final seeded = [
      for (final row in rows.cast<Map<String, dynamic>>())
        row['type'] as String,
    ];

    for (final name in seeded) {
      expect(threatTypeApiName(threatTypeFromString(name)), name);
    }
    expect(
      ThreatType.values.map(threatTypeApiName),
      unorderedEquals(seeded),
      reason: 'the client knows exactly the seeded hazard types',
    );
  });

  test('names the backend never sends read as unknown', () {
    expect(threatTypeFromString('INFO'), ThreatType.unknown);
    expect(threatTypeFromString('storm_wind'), ThreatType.unknown);
    expect(threatTypeFromString(''), ThreatType.unknown);
  });
}
