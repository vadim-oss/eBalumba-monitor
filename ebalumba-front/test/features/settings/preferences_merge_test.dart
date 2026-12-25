import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:flutter_test/flutter_test.dart';

ThreatTypeConfig _config(String id, String name) {
  return ThreatTypeConfig(
    id: id,
    displayName: name,
    icon: id.toLowerCase(),
    speechLabel: name,
  );
}

/// Shape of `GET /preferences`: every entry listed, in the server's order.
NotificationPreferences _server() {
  return NotificationPreferences.fromJson({
    'officialAlertLevels': [
      {'alertLevel': 'YELLOW', 'soundEnabled': false, 'textToSpeech': false},
      {'alertLevel': 'RED', 'soundEnabled': true, 'textToSpeech': true},
    ],
    'threatTypes': [
      {
        'threatType': 'FLOOD',
        'displayEnabled': true,
        'soundEnabled': true,
        'textToSpeech': false,
      },
      {
        'threatType': 'HAZMAT',
        'displayEnabled': true,
        'soundEnabled': true,
        'textToSpeech': true,
      },
      {
        'threatType': 'STORM_WIND',
        'displayEnabled': false,
        'soundEnabled': false,
        'textToSpeech': true,
      },
    ],
    'signalKinds': [
      {'signalKind': 'INFO', 'displayEnabled': true, 'textToSpeech': true},
    ],
  });
}

void main() {
  test(
    'server preferences are arranged RED, YELLOW, catalogue order, INFO',
    () {
      final catalog = [
        _config('STORM_WIND', 'High winds'),
        _config('FLOOD', 'Flood'),
      ];
      final arranged = preferencesForCatalog(catalog, _server());

      expect(arranged.officialAlertLevels.map((item) => item.alertLevel), [
        'RED',
        'YELLOW',
      ]);
      expect(arranged.officialFor('RED').soundEnabled, isTrue);
      expect(arranged.officialFor('YELLOW').textToSpeech, isFalse);
      expect(
        arranged.threatTypes.map((item) => threatTypeApiName(item.threatType)),
        ['STORM_WIND', 'FLOOD'],
        reason: 'HAZMAT is not in the catalogue',
      );
      expect(arranged.threatFor(ThreatType.stormWind).displayEnabled, isFalse);
      expect(arranged.threatFor(ThreatType.stormWind).textToSpeech, isTrue);
      expect(arranged.threatFor(ThreatType.flood).soundEnabled, isTrue);
      expect(arranged.signalKinds, hasLength(1));
      expect(arranged.signalFor(SignalKind.info).textToSpeech, isTrue);
    },
  );

  test('entries the server did not list are shown and silent', () {
    final arranged = preferencesForCatalog([
      _config('WILDFIRE', 'Wildfire'),
    ], NotificationPreferences.empty);

    expect(arranged.officialFor('RED').soundEnabled, isFalse);
    expect(arranged.officialFor('RED').textToSpeech, isFalse);
    final wildfire = arranged.threatFor(ThreatType.wildfire);
    expect(wildfire.displayEnabled, isTrue);
    expect(wildfire.soundEnabled, isFalse);
    expect(wildfire.textToSpeech, isFalse);
    expect(arranged.signalFor(SignalKind.info).displayEnabled, isTrue);
    expect(arranged.signalFor(SignalKind.info).textToSpeech, isFalse);
  });

  test('preferences compare by value', () {
    final catalog = [_config('STORM_WIND', 'High winds')];
    final left = preferencesForCatalog(catalog, _server());
    final right = preferencesForCatalog(catalog, _server());
    expect(left, equals(right));
    expect(left.hashCode, right.hashCode);

    final changed = right.copyWith(
      threatTypes: [
        right.threatFor(ThreatType.stormWind).copyWith(soundEnabled: true),
      ],
    );
    expect(left, isNot(equals(changed)));
    expect(
      right.copyWith(
        officialAlertLevels: right.officialAlertLevels.reversed.toList(),
      ),
      isNot(equals(right)),
    );
  });
}
