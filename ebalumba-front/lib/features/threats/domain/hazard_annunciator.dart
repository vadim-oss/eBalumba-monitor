import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/notifications/local_notification_service.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/hazard_alert_policy.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';

/// Announces new and changed ACTIVE hazards of the user's region while the
/// app runs: a system notification on the type's sound-class channel, the
/// in-app alert sound when no notification can play it, and speech.
/// Decisions come from [HazardAlertTracker] and [planHazardAnnouncement].
class HazardAnnunciator {
  HazardAnnunciator({
    required this._notifier,
    required this._speak,
    required this._playSound,
  });

  final HazardNotifier _notifier;
  final Future<void> Function(String label, String region) _speak;
  final Future<void> Function() _playSound;
  final HazardAlertTracker _tracker = HazardAlertTracker();

  /// Events this annunciator has a system notification shown for.
  final Set<String> _notified = {};

  /// Takes [events] (a snapshot) as known without announcing them and
  /// removes the notifications of hazards missing from it.
  Future<void> prime(List<ThreatEvent> events) async {
    _tracker.prime(events);
    final activeIds = {
      for (final event in events)
        if (event.status == ThreatStatus.active) event.id,
    };
    final ended = [
      for (final eventId in _notified)
        if (!activeIds.contains(eventId)) eventId,
    ];
    _notified.removeAll(ended);
    await Future.wait([
      for (final eventId in ended)
        _guard('cancel', () => _notifier.cancel(eventId)),
    ]);
  }

  Future<void> onLiveUpdate(
    String eventId,
    List<ThreatEvent> current,
    NotificationPreferences preferences,
  ) async {
    final change = _tracker.onLiveUpdate(eventId, current);
    if (change == HazardChange.clear) {
      if (_notified.remove(eventId)) {
        await _guard('cancel', () => _notifier.cancel(eventId));
      }
      return;
    }
    if (change == HazardChange.none ||
        (change == HazardChange.refresh && !_notified.contains(eventId))) {
      return;
    }
    final event = current.firstWhere((item) => item.id == eventId);
    final plan = planHazardAnnouncement(
      change: change,
      preference: preferences.threatFor(event.threatType),
      soundClass: event.soundClass,
      notificationsAvailable: await _notificationsAvailable(),
    );
    if (plan == null) {
      return;
    }
    if (plan.notify) {
      _notified.add(eventId);
    }
    await Future.wait([
      if (plan.notify)
        _guard(
          'show',
          () => _notifier.show(
            HazardNotification(
              eventId: event.id,
              title: event.title,
              body: event.regionName,
              soundClass: plan.soundClass,
              alertAgain: plan.alertAgain,
            ),
          ),
        ),
      if (plan.playInAppSound) _guard('sound', _playSound),
      if (plan.speak)
        _guard(
          'speech',
          () => _speak(
            event.speechLabel.isEmpty ? event.title : event.speechLabel,
            event.regionName,
          ),
        ),
    ]);
  }

  /// Without a system notification the app plays the sound itself.
  Future<bool> _notificationsAvailable() async {
    try {
      return await _notifier.isAvailable();
    } catch (error, stack) {
      logAppError('hazard_announce_available', error, stack);
      return false;
    }
  }

  /// One failing channel (no TTS engine, notification error) must not stop
  /// the others.
  Future<void> _guard(String channel, Future<void> Function() action) async {
    try {
      await action();
    } catch (error, stack) {
      logAppError('hazard_announce_$channel', error, stack);
    }
  }
}
