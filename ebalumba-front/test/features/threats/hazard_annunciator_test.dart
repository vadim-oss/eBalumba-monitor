import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/hazard_annunciator.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/hazard_events.dart';

void main() {
  const allOn = NotificationPreferences(
    officialAlertLevels: [],
    threatTypes: [
      ThreatPreference(
        threatType: ThreatType.stormTornado,
        displayEnabled: true,
        soundEnabled: true,
        textToSpeech: true,
      ),
    ],
    signalKinds: [],
  );

  late _RecordingNotifier notifier;
  late List<String> spoken;
  late int sounds;
  late HazardAnnunciator annunciator;

  setUp(() {
    notifier = _RecordingNotifier();
    spoken = [];
    sounds = 0;
    annunciator = HazardAnnunciator(
      notifier: notifier,
      speak: (label, region) async => spoken.add('$label @ $region'),
      playSound: () async => sounds++,
    );
  });

  test('a new hazard in the region notifies and speaks once', () async {
    annunciator.prime(const []);

    await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);
    await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);

    expect(notifier.shown, hasLength(1));
    final shown = notifier.shown.single;
    expect(shown.eventId, 'event-1');
    expect(shown.title, 'Tornado');
    expect(shown.body, 'Lakeshire Harbour');
    expect(shown.soundClass, HazardSoundClass.alarm);
    expect(shown.alertAgain, isTrue);
    expect(spoken, ['tornado @ Lakeshire Harbour']);
    expect(sounds, 0);
  });

  test('a newer version updates its notification silently', () async {
    annunciator.prime(const []);
    await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);

    await annunciator.onLiveUpdate('event-1', [hazardEvent(version: 2)], allOn);

    expect(notifier.shown, hasLength(2));
    expect(notifier.shown.last.alertAgain, isFalse);
    expect(spoken, hasLength(1));
  });

  test('a known hazard that was never notified is not refreshed', () async {
    annunciator.prime([hazardEvent()]);

    await annunciator.onLiveUpdate('event-1', [hazardEvent(version: 2)], allOn);

    expect(notifier.shown, isEmpty);
    expect(spoken, isEmpty);
  });

  test('an ended hazard removes its notification', () async {
    annunciator.prime(const []);
    await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);

    await annunciator.onLiveUpdate('event-1', const [], allOn);

    expect(notifier.cancelled, ['event-1']);
  });

  test(
    'a snapshot without a notified hazard removes its notification',
    () async {
      await annunciator.prime(const []);
      await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);
      await annunciator.onLiveUpdate('event-2', [
        hazardEvent(),
        hazardEvent(id: 'event-2'),
      ], allOn);
      expect(notifier.shown, hasLength(2));

      // event-1 ended while the stream was down; event-2 is still active.
      await annunciator.prime([hazardEvent(id: 'event-2')]);
      expect(notifier.cancelled, ['event-1']);

      // Forgotten: back in the region, it is new for the user again.
      await annunciator.onLiveUpdate('event-1', [
        hazardEvent(),
        hazardEvent(id: 'event-2'),
      ], allOn);
      expect(notifier.shown, hasLength(3));
      expect(notifier.shown.last.alertAgain, isTrue);
    },
  );

  test(
    'without system notifications plays the alert sound in the app',
    () async {
      notifier.available = false;
      annunciator.prime(const []);

      await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);

      expect(notifier.shown, isEmpty);
      expect(sounds, 1);
      expect(spoken, hasLength(1));
    },
  );

  test('a permission granted later is used for the next hazard', () async {
    notifier.available = false;
    await annunciator.prime(const []);
    await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);
    expect(notifier.shown, isEmpty);
    expect(sounds, 1);

    notifier.available = true;
    await annunciator.onLiveUpdate('event-2', [
      hazardEvent(),
      hazardEvent(id: 'event-2'),
    ], allOn);

    expect(notifier.shown.single.eventId, 'event-2');
    expect(sounds, 1, reason: 'the notification carries the sound');
  });

  test('a failing channel does not stop the others', () async {
    notifier.failShow = true;
    annunciator.prime(const []);

    await annunciator.onLiveUpdate('event-1', [hazardEvent()], allOn);

    expect(spoken, hasLength(1));
  });

  test('speaks the title when the catalogue has no speech label', () async {
    annunciator.prime(const []);

    await annunciator.onLiveUpdate('event-1', [
      hazardEvent(speechLabel: ''),
    ], allOn);

    expect(spoken, ['Tornado @ Lakeshire Harbour']);
  });
}

class _RecordingNotifier implements HazardNotifier {
  bool available = true;

  @override
  Future<bool> isAvailable() async => available;
  bool failShow = false;
  final shown = <HazardNotification>[];
  final cancelled = <String>[];

  @override
  Future<void> show(HazardNotification notification) async {
    if (failShow) {
      throw StateError('notifications down');
    }
    shown.add(notification);
  }

  @override
  Future<void> cancel(String eventId) async => cancelled.add(eventId);
}
