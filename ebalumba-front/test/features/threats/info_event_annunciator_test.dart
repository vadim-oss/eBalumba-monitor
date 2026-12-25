import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/info_event_annunciator.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../support/l10n.dart';

void main() {
  const prefsOn = NotificationPreferences(
    officialAlertLevels: [],
    threatTypes: [],
    signalKinds: [
      SignalKindPreference(
        signalKind: SignalKind.info,
        displayEnabled: true,
        textToSpeech: true,
      ),
    ],
  );

  InfoEvent event({
    String id = 'info-1',
    int version = 1,
    InfoEventStatus status = InfoEventStatus.active,
    String? summary = 'Storm Ada is approaching the coast',
  }) {
    return InfoEvent(
      id: id,
      version: version,
      status: status,
      horizon: InfoHorizon.shortLived,
      scopeType: ThreatScope.country,
      lastEvidenceAt: DateTime.utc(2026, 9, 19, 10),
      expiresAt: DateTime.utc(2026, 9, 19, 11),
      summary: summary,
      countryName: 'Arcadia',
      items: const [
        InfoEventItem(
          mentionedModels: ['Storm Ada'],
          evidenceText: 'storm ada approaching',
        ),
      ],
    );
  }

  test('does not announce the primed snapshot', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    final snapshot = event();
    annunciator.prime([snapshot]);
    await annunciator.onLiveEvent(snapshot, prefsOn);
    expect(spoken, isEmpty);
  });

  test('announces a new ACTIVE version after priming', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    annunciator.prime([event()]);
    await annunciator.onLiveEvent(event(version: 2), prefsOn);
    expect(spoken, ['Storm Ada is approaching the coast']);
  });

  test('does not announce the same eventId/version twice', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    annunciator.prime(const []);
    final next = event(version: 2);
    await annunciator.onLiveEvent(next, prefsOn);
    await annunciator.onLiveEvent(next, prefsOn);
    expect(spoken, ['Storm Ada is approaching the coast']);
  });

  test('does not announce events seen again after reconnect priming', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    final live = event(version: 2);
    annunciator.prime(const []);
    await annunciator.onLiveEvent(live, prefsOn);
    expect(spoken, ['Storm Ada is approaching the coast']);
    annunciator.prime([live]);
    await annunciator.onLiveEvent(live, prefsOn);
    expect(spoken, ['Storm Ada is approaching the coast']);
  });

  test('does not announce EXPIRED events', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    annunciator.prime(const []);
    await annunciator.onLiveEvent(
      event(version: 2, status: InfoEventStatus.expired),
      prefsOn,
    );
    expect(spoken, isEmpty);
  });

  test('is silent while information is not shown', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    const hidden = NotificationPreferences(
      officialAlertLevels: [],
      threatTypes: [],
      signalKinds: [
        SignalKindPreference(
          signalKind: SignalKind.info,
          displayEnabled: false,
          textToSpeech: true,
        ),
      ],
    );
    annunciator.prime(const []);
    await annunciator.onLiveEvent(event(version: 2), hidden);
    expect(spoken, isEmpty);
  });

  test('a snapshot forgets items missing from it', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    annunciator.prime([event(), event(id: 'info-2')]);
    annunciator.prime([event(id: 'info-2')]);

    await annunciator.onLiveEvent(event(), prefsOn);
    await annunciator.onLiveEvent(event(id: 'info-2'), prefsOn);

    expect(spoken, ['Storm Ada is approaching the coast']);
  });

  test('uses deterministic item text when summary is missing', () async {
    final spoken = <String>[];
    final annunciator = InfoEventAnnunciator(
      l10n: testL10n,
      threatTypeLabel: (type) => type.name,
      speak: (label, _) async => spoken.add(label),
    );
    annunciator.prime(const []);
    await annunciator.onLiveEvent(event(summary: null), prefsOn);
    expect(spoken.single, contains('Storm Ada'));
  });
}
