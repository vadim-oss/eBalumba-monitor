import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_annunciator.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../support/l10n.dart';

void main() {
  test(
    'does not announce the first snapshot, only a later level change',
    () async {
      final spoken = <String>[];
      final sounds = <int>[];
      final annunciator = OfficialAlertAnnunciator(
        l10n: testL10n,
        speak: (label, _) async => spoken.add(label),
        playSound: () async => sounds.add(1),
      );
      const prefs = NotificationPreferences(
        officialAlertLevels: [
          OfficialAlertLevelPreference(
            alertLevel: 'RED',
            soundEnabled: true,
            textToSpeech: true,
          ),
          OfficialAlertLevelPreference(
            alertLevel: 'YELLOW',
            soundEnabled: false,
            textToSpeech: false,
          ),
        ],
        threatTypes: [],
        signalKinds: [],
      );

      await annunciator.onLevel('RED', prefs);
      expect(spoken, isEmpty);
      expect(sounds, isEmpty);

      await annunciator.onLevel('RED', prefs);
      expect(spoken, isEmpty);

      await annunciator.onLevel('YELLOW', prefs);
      expect(spoken, isEmpty);
      expect(sounds, isEmpty);

      await annunciator.onLevel('RED', prefs);
      expect(spoken, isNotEmpty);
      expect(sounds, [1]);
    },
  );
}
