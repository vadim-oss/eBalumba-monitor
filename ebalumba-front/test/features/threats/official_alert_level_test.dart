import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('normalizeOfficialAlertLevel', () {
    test('normalizes provider casing', () {
      expect(normalizeOfficialAlertLevel('Red'), officialAlertLevelRed);
      expect(normalizeOfficialAlertLevel('Yellow'), officialAlertLevelYellow);
      expect(normalizeOfficialAlertLevel(' yellow '), officialAlertLevelYellow);
    });

    test('is null when the payload carries no level', () {
      expect(normalizeOfficialAlertLevel(null), isNull);
      expect(normalizeOfficialAlertLevel(''), isNull);
      expect(normalizeOfficialAlertLevel('   '), isNull);
    });

    test('degrades an unknown level to RED', () {
      expect(normalizeOfficialAlertLevel('Orange'), officialAlertLevelRed);
    });
  });

  group('aggregateOfficialAlertLevel', () {
    test('is null without alerts', () {
      expect(aggregateOfficialAlertLevel(const []), isNull);
    });

    test('is YELLOW only when every alert is Yellow', () {
      expect(
        aggregateOfficialAlertLevel(const ['YELLOW', 'YELLOW']),
        officialAlertLevelYellow,
      );
    });

    test('is RED when any alert is Red', () {
      expect(
        aggregateOfficialAlertLevel(const ['YELLOW', 'RED']),
        officialAlertLevelRed,
      );
    });
  });

  group('officialAlertFillColorHex', () {
    test('collapses every Yellow alert to the shared yellow', () {
      expect(
        officialAlertFillColorHex(
          alertLevel: 'YELLOW',
          typeColorHex: '#FF6B6B',
        ),
        officialAlertYellowHex,
      );
      expect(
        officialAlertFillColorHex(
          alertLevel: 'YELLOW',
          typeColorHex: '#8B4513',
        ),
        officialAlertYellowHex,
      );
    });

    test('keeps the per-type colour for Red and for a missing level', () {
      expect(
        officialAlertFillColorHex(alertLevel: 'RED', typeColorHex: '#FF6B6B'),
        '#FF6B6B',
      );
      expect(
        officialAlertFillColorHex(alertLevel: null, typeColorHex: '#8B4513'),
        '#8B4513',
      );
    });
  });

  group('officialAlertLevelRank', () {
    test('ranks Red above Yellow', () {
      expect(
        officialAlertLevelRank(officialAlertLevelRed),
        lessThan(officialAlertLevelRank(officialAlertLevelYellow)),
      );
    });

    test('treats a missing level as Red', () {
      expect(
        officialAlertLevelRank(null),
        officialAlertLevelRank(officialAlertLevelRed),
      );
    });
  });
}
