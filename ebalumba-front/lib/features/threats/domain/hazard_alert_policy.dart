import 'package:ebalumba_front/core/notifications/hazard_sound_class.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';

/// What a live update means for the user, per event.
enum HazardChange {
  /// Nothing to announce: an already known version or a stale update.
  none,

  /// A hazard that is new for the user, a hazard whose type changed
  /// (hail -> tornado) or one that is ACTIVE again.
  alert,

  /// A newer version with the same hazard (more evidence, new confidence):
  /// the shown notification is updated without sound.
  refresh,

  /// The event left the user's region or its status is not ACTIVE.
  clear,
}

/// Remembers which hazard versions the user has already been told about,
/// for the ACTIVE hazards of the user's region only.
///
/// The snapshot loaded at start, after a reconnect or after a resume is
/// [prime]d, never announced: only live `threat.updated` events can alert.
class HazardAlertTracker {
  final Map<String, _SeenHazard> _seen = {};
  bool _primed = false;

  /// Remembers the ACTIVE hazards of [events] and forgets every other one.
  /// Returns the ids of the forgotten hazards: they ended or left the region
  /// while no live update said so.
  Set<String> prime(Iterable<ThreatEvent> events) {
    final active = <String, _SeenHazard>{
      for (final event in events)
        if (event.status == ThreatStatus.active)
          event.id: _SeenHazard(event.version, event.threatType),
    };
    final ended = {
      for (final id in _seen.keys)
        if (!active.containsKey(id)) id,
    };
    _seen
      ..clear()
      ..addAll(active);
    _primed = true;
    return ended;
  }

  /// [current] is the ACTIVE event list of the user's region refetched after
  /// the update for [eventId].
  HazardChange onLiveUpdate(String eventId, List<ThreatEvent> current) {
    final event = _find(current, eventId);
    if (event == null || event.status != ThreatStatus.active) {
      return _seen.remove(eventId) == null
          ? HazardChange.none
          : HazardChange.clear;
    }
    if (!_primed) {
      prime(current);
      return HazardChange.none;
    }
    final previous = _seen[eventId];
    if (previous != null && event.version <= previous.version) {
      return HazardChange.none;
    }
    _seen[eventId] = _SeenHazard(event.version, event.threatType);
    if (previous == null || previous.threatType != event.threatType) {
      return HazardChange.alert;
    }
    return HazardChange.refresh;
  }

  static ThreatEvent? _find(List<ThreatEvent> events, String id) {
    for (final event in events) {
      if (event.id == id) {
        return event;
      }
    }
    return null;
  }
}

class _SeenHazard {
  const _SeenHazard(this.version, this.threatType);

  final int version;
  final ThreatType threatType;
}

/// How one hazard change is announced.
class HazardAnnouncement {
  const HazardAnnouncement({
    required this.notify,
    required this.alertAgain,
    required this.soundClass,
    required this.playInAppSound,
    required this.speak,
  });

  /// Post (or update) the system notification.
  final bool notify;

  /// False for a silent in-place update of the shown notification.
  final bool alertAgain;

  /// Notification channel: the type's class, or silent when the user muted
  /// the type's sound.
  final HazardSoundClass soundClass;

  /// No system notification can carry the sound, so the app plays it.
  final bool playInAppSound;

  /// Text-to-speech announcement.
  final bool speak;
}

/// Applies the user's per-type preferences (screen, sound, voice) and the
/// device notification switch to a [HazardChange]. Null: announce nothing.
HazardAnnouncement? planHazardAnnouncement({
  required HazardChange change,
  required ThreatPreference preference,
  required HazardSoundClass soundClass,
  required bool notificationsAvailable,
}) {
  if (!preference.displayEnabled) {
    return null;
  }
  final audible = preference.soundEnabled && soundClass.audible;
  final channel = audible ? soundClass : HazardSoundClass.silent;
  switch (change) {
    case HazardChange.none:
    case HazardChange.clear:
      return null;
    case HazardChange.refresh:
      if (!notificationsAvailable) {
        return null;
      }
      return HazardAnnouncement(
        notify: true,
        alertAgain: false,
        soundClass: channel,
        playInAppSound: false,
        speak: false,
      );
    case HazardChange.alert:
      return HazardAnnouncement(
        notify: notificationsAvailable,
        alertAgain: true,
        soundClass: channel,
        playInAppSound: audible && !notificationsAvailable,
        speak: preference.textToSpeech,
      );
  }
}
