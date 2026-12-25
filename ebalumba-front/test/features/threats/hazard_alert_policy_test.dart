import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/hazard_alert_policy.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/hazard_events.dart';

void main() {
  group('HazardAlertTracker', () {
    test('never announces the primed snapshot', () {
      final tracker = HazardAlertTracker()..prime([hazardEvent()]);

      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent()]),
        HazardChange.none,
      );
    });

    test('a snapshot forgets hazards missing from it', () {
      final tracker = HazardAlertTracker()
        ..prime([hazardEvent(), hazardEvent(id: 'event-2')]);

      final ended = tracker.prime([
        hazardEvent(id: 'event-2'),
        hazardEvent(id: 'event-3', status: ThreatStatus.stale),
      ]);

      expect(ended, {'event-1'});
      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent()]),
        HazardChange.alert,
        reason: 'a forgotten hazard that comes back is new for the user',
      );
      expect(
        tracker.onLiveUpdate('event-2', [hazardEvent(id: 'event-2')]),
        HazardChange.none,
      );
    });

    test('alerts on a hazard that is new for the user', () {
      final tracker = HazardAlertTracker()..prime(const []);

      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent()]),
        HazardChange.alert,
      );
      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent()]),
        HazardChange.none,
        reason: 'the same version is a duplicate delivery',
      );
    });

    test('refreshes a newer version of the same hazard without alerting', () {
      final tracker = HazardAlertTracker()..prime([hazardEvent()]);

      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent(version: 2)]),
        HazardChange.refresh,
      );
      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent(version: 1)]),
        HazardChange.none,
        reason: 'an older version arriving late changes nothing',
      );
    });

    test('alerts again when the hazard type changes', () {
      final tracker = HazardAlertTracker()
        ..prime([hazardEvent(type: ThreatType.stormHail)]);

      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent(version: 2)]),
        HazardChange.alert,
      );
    });

    test('clears an event that left the region or ended, once', () {
      final tracker = HazardAlertTracker()..prime([hazardEvent()]);

      expect(tracker.onLiveUpdate('event-1', const []), HazardChange.clear);
      expect(tracker.onLiveUpdate('event-1', const []), HazardChange.none);
      expect(
        tracker.onLiveUpdate('event-2', [
          hazardEvent(id: 'event-2', status: ThreatStatus.stale),
        ]),
        HazardChange.none,
      );
    });

    test('alerts when an ended event becomes ACTIVE again', () {
      final tracker = HazardAlertTracker()..prime([hazardEvent()]);
      tracker.onLiveUpdate('event-1', const []);

      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent(version: 3)]),
        HazardChange.alert,
      );
    });

    test('treats the first update before any snapshot as the snapshot', () {
      final tracker = HazardAlertTracker();

      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent()]),
        HazardChange.none,
      );
      expect(
        tracker.onLiveUpdate('event-1', [hazardEvent(version: 2)]),
        HazardChange.refresh,
      );
    });
  });

  group('planHazardAnnouncement', () {
    const tornado = ThreatPreference(
      threatType: ThreatType.stormTornado,
      displayEnabled: true,
      soundEnabled: true,
      textToSpeech: true,
    );

    HazardAnnouncement? plan(
      HazardChange change, {
      ThreatPreference preference = tornado,
      HazardSoundClass soundClass = HazardSoundClass.alarm,
      bool notifications = true,
    }) {
      return planHazardAnnouncement(
        change: change,
        preference: preference,
        soundClass: soundClass,
        notificationsAvailable: notifications,
      );
    }

    test('an alert notifies on the type channel and speaks', () {
      final result = plan(HazardChange.alert)!;

      expect(result.notify, isTrue);
      expect(result.alertAgain, isTrue);
      expect(result.soundClass, HazardSoundClass.alarm);
      expect(result.playInAppSound, isFalse);
      expect(result.speak, isTrue);
    });

    test('a muted type goes to the silent channel and plays nothing', () {
      final result = plan(
        HazardChange.alert,
        preference: tornado.copyWith(soundEnabled: false, textToSpeech: false),
      )!;

      expect(result.notify, isTrue);
      expect(result.soundClass, HazardSoundClass.silent);
      expect(result.playInAppSound, isFalse);
      expect(result.speak, isFalse);
    });

    test('a silent class stays silent even with sound on', () {
      expect(
        plan(
          HazardChange.alert,
          soundClass: HazardSoundClass.silent,
        )!.soundClass,
        HazardSoundClass.silent,
      );
      expect(
        plan(
          HazardChange.alert,
          soundClass: HazardSoundClass.silent,
          notifications: false,
        )!.playInAppSound,
        isFalse,
      );
    });

    test('without system notifications the app plays the sound itself', () {
      final result = plan(HazardChange.alert, notifications: false)!;

      expect(result.notify, isFalse);
      expect(result.playInAppSound, isTrue);
      expect(result.speak, isTrue);
    });

    test('a refresh only updates the notification, silently', () {
      final result = plan(HazardChange.refresh)!;

      expect(result.notify, isTrue);
      expect(result.alertAgain, isFalse);
      expect(result.playInAppSound, isFalse);
      expect(result.speak, isFalse);
      expect(plan(HazardChange.refresh, notifications: false), isNull);
    });

    test('a hidden type, no change and a clear announce nothing', () {
      expect(
        plan(
          HazardChange.alert,
          preference: tornado.copyWith(displayEnabled: false),
        ),
        isNull,
      );
      expect(plan(HazardChange.none), isNull);
      expect(plan(HazardChange.clear), isNull);
    });
  });
}
