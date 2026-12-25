import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';

/// Plays official-alert sound/TTS only when the relevant level actually
/// changes, not on snapshot reload or SSE reconnect of the same state.
class OfficialAlertAnnunciator {
  OfficialAlertAnnunciator({
    required this._l10n,
    required this._speak,
    required this._playSound,
  });

  final AppLocalizations _l10n;
  final Future<void> Function(String label, String region) _speak;
  final Future<void> Function() _playSound;
  String? _lastLevel;
  bool _primed = false;

  void prime(String? level) {
    _lastLevel = _normalize(level);
    _primed = true;
  }

  Future<void> onLevel(String? level, NotificationPreferences preferences) {
    final next = _normalize(level);
    if (!_primed) {
      _lastLevel = next;
      _primed = true;
      return Future.value();
    }
    if (next == _lastLevel) {
      return Future.value();
    }
    _lastLevel = next;
    if (next == null) {
      return Future.value();
    }
    final pref = preferences.officialFor(next);
    return Future.wait([
      if (pref.soundEnabled) _playSound(),
      if (pref.textToSpeech) _speak(_l10n.officialAlertLevelSpeech(next), ''),
    ]);
  }

  String? _normalize(String? level) {
    if (level == null || level.isEmpty) {
      return null;
    }
    return level.toUpperCase();
  }
}
