import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:ebalumba_front/core/storage/local_settings_store.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('reads the catalogue sound classes and falls back to alert', () {
    expect(hazardSoundClassFromString('hazard_alarm'), HazardSoundClass.alarm);
    expect(hazardSoundClassFromString('hazard_alert'), HazardSoundClass.alert);
    expect(
      hazardSoundClassFromString('hazard_silent'),
      HazardSoundClass.silent,
    );
    expect(hazardSoundClassFromString('siren'), HazardSoundClass.alert);
    expect(hazardSoundClassFromString(null), HazardSoundClass.alert);
    expect(HazardSoundClass.silent.audible, isFalse);
  });

  test('an event carries the sound class of its catalogue display', () {
    final event = ThreatEvent.fromJson({
      'id': 'event-1',
      'version': 1,
      'threatType': 'STORM_TORNADO',
      'status': 'ACTIVE',
      'lastEvidenceAt': '2026-10-26T10:00:00Z',
      'display': {'title': 'Tornado', 'sound': 'hazard_alarm'},
    });

    expect(event.soundClass, HazardSoundClass.alarm);
    expect(
      ThreatEvent.fromJson({
        'id': 'e',
        'threatType': 'STORM',
        'lastEvidenceAt': '2026-10-26T10:00:00Z',
      }).soundClass,
      HazardSoundClass.alert,
    );
  });

  test('notification ids are stable per event and non-negative', () {
    final id = hazardNotificationId('2f0c8a51-0b5e-4c33-9d7e-1f2a3b4c5d6e');

    expect(id, hazardNotificationId('2f0c8a51-0b5e-4c33-9d7e-1f2a3b4c5d6e'));
    expect(id, isNot(hazardNotificationId('another-event')));
    expect(id, inInclusiveRange(0, 0x7fffffff));
  });

  test('system notifications are on until the user turns them off', () async {
    SharedPreferences.setMockInitialValues({});
    final store = LocalSettingsStore();

    expect(await store.readHazardNotificationsEnabled(), isTrue);
    await store.saveHazardNotificationsEnabled(false);
    expect(await store.readHazardNotificationsEnabled(), isFalse);
  });
}
