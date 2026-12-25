/// Notification class of a hazard type, from the catalogue's `defaultSound`
/// (`display.sound` on an event). Each class is one Android notification
/// channel, so the user can tune each class in the system settings.
enum HazardSoundClass {
  /// Life-threatening hazards: highest importance, sound and vibration.
  alarm('hazard_alarm'),

  /// Other hazards: high importance with sound.
  alert('hazard_alert'),

  /// Low-importance notification without sound or vibration.
  silent('hazard_silent');

  const HazardSoundClass(this.channelId);

  /// Wire name in the catalogue and Android notification channel id.
  final String channelId;

  bool get audible => this != HazardSoundClass.silent;
}

/// Unknown or missing values fall back to [HazardSoundClass.alert], so a new
/// class added on the backend still notifies with sound.
HazardSoundClass hazardSoundClassFromString(String? value) {
  for (final soundClass in HazardSoundClass.values) {
    if (soundClass.channelId == value) {
      return soundClass;
    }
  }
  return HazardSoundClass.alert;
}
