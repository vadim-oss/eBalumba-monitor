import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';

/// Speaks ACTIVE InfoEvents after a live SSE+HTTP resync, never on snapshot
/// reload, reconnect, an already known eventId/version, or EXPIRED status.
/// Like hazards, information is spoken only while it is shown.
class InfoEventAnnunciator {
  InfoEventAnnunciator({
    required this._l10n,
    required this._threatTypeLabel,
    required this._speak,
  });

  final AppLocalizations _l10n;

  /// Spoken name of a hazard type mentioned by an information item.
  final String Function(ThreatType type) _threatTypeLabel;
  final Future<void> Function(String label, String region) _speak;

  /// Latest known version of every ACTIVE information item.
  final Map<String, int> _seen = {};
  bool _primed = false;

  /// Takes the ACTIVE items of [events] (a snapshot) as known and forgets
  /// every other one.
  void prime(List<InfoEvent> events) {
    _seen
      ..clear()
      ..addAll({
        for (final event in events)
          if (event.status == InfoEventStatus.active) event.id: event.version,
      });
    _primed = true;
  }

  Future<void> onLiveEvent(
    InfoEvent event,
    NotificationPreferences preferences,
  ) {
    final active = event.status == InfoEventStatus.active;
    if (!_primed) {
      _primed = true;
      if (active) {
        _seen[event.id] = event.version;
      }
      return Future.value();
    }
    if (!active) {
      _seen.remove(event.id);
      return Future.value();
    }
    final previous = _seen[event.id];
    if (previous != null && event.version <= previous) {
      return Future.value();
    }
    _seen[event.id] = event.version;
    final preference = preferences.signalFor(SignalKind.info);
    if (!preference.displayEnabled || !preference.textToSpeech) {
      return Future.value();
    }
    return _speak(
      event.speechText(_threatTypeLabel) ?? _l10n.infoMessageFallback,
      event.regionName,
    );
  }
}
