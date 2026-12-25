import 'package:ebalumba_front/core/speech/threat_speech_service.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_annunciator.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/l10n.dart';

void main() {
  test('speech is English and names the region when there is one', () {
    expect(testL10n.speechLanguage, 'en-US');
    expect(
      speechPhrase(
        testL10n,
        threatLabel: 'Tornado warning',
        regionName: 'Lakeshire',
      ),
      'Attention. Tornado warning in Lakeshire.',
    );
    expect(
      speechPhrase(testL10n, threatLabel: 'Tornado warning', regionName: ' '),
      'Attention. Tornado warning.',
    );
  });

  test('a new official level is announced by its localized name', () async {
    final spoken = <String>[];
    final annunciator = OfficialAlertAnnunciator(
      l10n: testL10n,
      speak: (label, _) async => spoken.add(label),
      playSound: () async {},
    );
    const voice = NotificationPreferences(
      officialAlertLevels: [
        OfficialAlertLevelPreference(
          alertLevel: 'RED',
          soundEnabled: false,
          textToSpeech: true,
        ),
        OfficialAlertLevelPreference(
          alertLevel: 'YELLOW',
          soundEnabled: false,
          textToSpeech: true,
        ),
      ],
      threatTypes: [],
      signalKinds: [],
    );

    annunciator.prime(null);
    await annunciator.onLevel('YELLOW', voice);
    await annunciator.onLevel('RED', voice);

    expect(spoken, ['yellow official alert level', 'red official alert level']);
  });
}
