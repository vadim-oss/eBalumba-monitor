import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:flutter_tts/flutter_tts.dart';

/// Speaks announcements in the language of [AppLocalizations.speechLanguage],
/// built from the localized speech templates. One instance serves every
/// annunciator (see `threatSpeechServiceProvider`); phrases are spoken one
/// after another, each waiting for the previous one to finish.
class ThreatSpeechService {
  ThreatSpeechService({required this._l10n, FlutterTts? tts})
    : _tts = tts ?? FlutterTts();

  final AppLocalizations _l10n;
  final FlutterTts _tts;
  Future<void> _queue = Future.value();
  bool _configured = false;

  Future<void> speak({
    required String threatLabel,
    required String regionName,
  }) {
    return speakPhrase(
      speechPhrase(_l10n, threatLabel: threatLabel, regionName: regionName),
    );
  }

  Future<void> speakPhrase(String phrase) {
    if (phrase.trim().isEmpty) {
      return Future.value();
    }
    final spoken = _queue.then((_) => _speakNow(phrase));
    _queue = spoken.catchError((Object _) {});
    return spoken;
  }

  Future<void> _speakNow(String phrase) async {
    if (!_configured) {
      await _tts.awaitSpeakCompletion(true);
      _configured = true;
    }
    await _tts.setLanguage(_l10n.speechLanguage);
    await _tts.speak(phrase);
  }
}

/// "Attention. {hazard} in {region}." or, without a region, "Attention. {hazard}."
String speechPhrase(
  AppLocalizations l10n, {
  required String threatLabel,
  required String regionName,
}) {
  final region = regionName.trim();
  return region.isEmpty
      ? l10n.speechAttention(threatLabel)
      : l10n.speechAttentionInRegion(threatLabel, region);
}
