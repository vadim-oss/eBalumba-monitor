import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/core/network/api_client.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:flutter/foundation.dart';

class ThreatPreference {
  const ThreatPreference({
    required this.threatType,
    required this.displayEnabled,
    required this.soundEnabled,
    required this.textToSpeech,
  });

  final ThreatType threatType;
  final bool displayEnabled;
  final bool soundEnabled;
  final bool textToSpeech;

  ThreatPreference copyWith({
    bool? displayEnabled,
    bool? soundEnabled,
    bool? textToSpeech,
  }) {
    return ThreatPreference(
      threatType: threatType,
      displayEnabled: displayEnabled ?? this.displayEnabled,
      soundEnabled: soundEnabled ?? this.soundEnabled,
      textToSpeech: textToSpeech ?? this.textToSpeech,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is ThreatPreference &&
      other.threatType == threatType &&
      other.displayEnabled == displayEnabled &&
      other.soundEnabled == soundEnabled &&
      other.textToSpeech == textToSpeech;

  @override
  int get hashCode =>
      Object.hash(threatType, displayEnabled, soundEnabled, textToSpeech);

  factory ThreatPreference.fromJson(Map<String, dynamic> json) {
    return ThreatPreference(
      threatType: threatTypeFromString(json['threatType']?.toString() ?? ''),
      displayEnabled: json['displayEnabled'] != false,
      soundEnabled: json['soundEnabled'] == true,
      textToSpeech: json['textToSpeech'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'threatType': threatTypeApiName(threatType),
      'displayEnabled': displayEnabled,
      'soundEnabled': soundEnabled,
      'textToSpeech': textToSpeech,
    };
  }
}

class OfficialAlertLevelPreference {
  const OfficialAlertLevelPreference({
    required this.alertLevel,
    required this.soundEnabled,
    required this.textToSpeech,
  });

  final String alertLevel;
  final bool soundEnabled;
  final bool textToSpeech;

  OfficialAlertLevelPreference copyWith({
    bool? soundEnabled,
    bool? textToSpeech,
  }) {
    return OfficialAlertLevelPreference(
      alertLevel: alertLevel,
      soundEnabled: soundEnabled ?? this.soundEnabled,
      textToSpeech: textToSpeech ?? this.textToSpeech,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is OfficialAlertLevelPreference &&
      other.alertLevel == alertLevel &&
      other.soundEnabled == soundEnabled &&
      other.textToSpeech == textToSpeech;

  @override
  int get hashCode => Object.hash(alertLevel, soundEnabled, textToSpeech);

  factory OfficialAlertLevelPreference.fromJson(Map<String, dynamic> json) {
    return OfficialAlertLevelPreference(
      alertLevel: (json['alertLevel']?.toString() ?? '').toUpperCase(),
      soundEnabled: json['soundEnabled'] == true,
      textToSpeech: json['textToSpeech'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'alertLevel': alertLevel,
      'soundEnabled': soundEnabled,
      'textToSpeech': textToSpeech,
    };
  }
}

class SignalKindPreference {
  const SignalKindPreference({
    required this.signalKind,
    required this.displayEnabled,
    required this.textToSpeech,
  });

  final SignalKind signalKind;
  final bool displayEnabled;
  final bool textToSpeech;

  SignalKindPreference copyWith({bool? displayEnabled, bool? textToSpeech}) {
    return SignalKindPreference(
      signalKind: signalKind,
      displayEnabled: displayEnabled ?? this.displayEnabled,
      textToSpeech: textToSpeech ?? this.textToSpeech,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is SignalKindPreference &&
      other.signalKind == signalKind &&
      other.displayEnabled == displayEnabled &&
      other.textToSpeech == textToSpeech;

  @override
  int get hashCode => Object.hash(signalKind, displayEnabled, textToSpeech);

  factory SignalKindPreference.fromJson(Map<String, dynamic> json) {
    return SignalKindPreference(
      signalKind: signalKindFromString(json['signalKind']?.toString() ?? ''),
      displayEnabled: json['displayEnabled'] != false,
      textToSpeech: json['textToSpeech'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'signalKind': signalKindApiName(signalKind),
      'displayEnabled': displayEnabled,
      'textToSpeech': textToSpeech,
    };
  }
}

class NotificationPreferences {
  const NotificationPreferences({
    required this.officialAlertLevels,
    required this.threatTypes,
    required this.signalKinds,
  });

  final List<OfficialAlertLevelPreference> officialAlertLevels;
  final List<ThreatPreference> threatTypes;
  final List<SignalKindPreference> signalKinds;

  static const empty = NotificationPreferences(
    officialAlertLevels: [],
    threatTypes: [],
    signalKinds: [],
  );

  OfficialAlertLevelPreference officialFor(String alertLevel) {
    final wanted = alertLevel.toUpperCase();
    for (final item in officialAlertLevels) {
      if (item.alertLevel.toUpperCase() == wanted) {
        return item;
      }
    }
    return silentOfficialAlertLevelPreference(wanted);
  }

  ThreatPreference threatFor(ThreatType type) {
    for (final item in threatTypes) {
      if (item.threatType == type) {
        return item;
      }
    }
    return silentThreatPreference(type);
  }

  SignalKindPreference signalFor(SignalKind kind) {
    for (final item in signalKinds) {
      if (item.signalKind == kind) {
        return item;
      }
    }
    return silentSignalKindPreference(kind);
  }

  bool displayEnabledFor(ThreatType type) => threatFor(type).displayEnabled;

  NotificationPreferences copyWith({
    List<OfficialAlertLevelPreference>? officialAlertLevels,
    List<ThreatPreference>? threatTypes,
    List<SignalKindPreference>? signalKinds,
  }) {
    return NotificationPreferences(
      officialAlertLevels: officialAlertLevels ?? this.officialAlertLevels,
      threatTypes: threatTypes ?? this.threatTypes,
      signalKinds: signalKinds ?? this.signalKinds,
    );
  }

  /// Same lists in the same order; the editor compares a draft with its
  /// baseline this way.
  @override
  bool operator ==(Object other) =>
      other is NotificationPreferences &&
      listEquals(other.officialAlertLevels, officialAlertLevels) &&
      listEquals(other.threatTypes, threatTypes) &&
      listEquals(other.signalKinds, signalKinds);

  @override
  int get hashCode => Object.hash(
    Object.hashAll(officialAlertLevels),
    Object.hashAll(threatTypes),
    Object.hashAll(signalKinds),
  );

  factory NotificationPreferences.fromJson(Map<String, dynamic> json) {
    return NotificationPreferences(
      officialAlertLevels: _mapList(
        json['officialAlertLevels'],
        OfficialAlertLevelPreference.fromJson,
      ),
      threatTypes: _mapList(json['threatTypes'], ThreatPreference.fromJson),
      signalKinds: _mapList(json['signalKinds'], SignalKindPreference.fromJson),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'officialAlertLevels': [
        for (final item in officialAlertLevels) item.toJson(),
      ],
      'threatTypes': [for (final item in threatTypes) item.toJson()],
      'signalKinds': [for (final item in signalKinds) item.toJson()],
    };
  }
}

/// Entry used for a level, hazard type or signal kind the server response
/// does not list (no installation yet): shown, but never announced. The
/// server lists every entry with its default once the installation exists.
OfficialAlertLevelPreference silentOfficialAlertLevelPreference(String level) {
  return OfficialAlertLevelPreference(
    alertLevel: level.toUpperCase(),
    soundEnabled: false,
    textToSpeech: false,
  );
}

ThreatPreference silentThreatPreference(ThreatType type) {
  return ThreatPreference(
    threatType: type,
    displayEnabled: true,
    soundEnabled: false,
    textToSpeech: false,
  );
}

SignalKindPreference silentSignalKindPreference(SignalKind kind) {
  return SignalKindPreference(
    signalKind: kind,
    displayEnabled: true,
    textToSpeech: false,
  );
}

/// The server preferences (`GET /preferences`, which lists every entry with
/// its default when the installation never changed it) arranged for the
/// settings editor: RED then YELLOW, hazard types in catalogue order, then
/// INFO. Hazard types outside the catalogue are left out.
NotificationPreferences preferencesForCatalog(
  List<ThreatTypeConfig> catalog,
  NotificationPreferences server,
) {
  return NotificationPreferences(
    officialAlertLevels: [
      server.officialFor(officialAlertLevelRed),
      server.officialFor(officialAlertLevelYellow),
    ],
    threatTypes: [
      for (final item in catalog)
        server.threatFor(threatTypeFromString(item.id)),
    ],
    signalKinds: [server.signalFor(SignalKind.info)],
  );
}

List<T> _mapList<T>(Object? raw, T Function(Map<String, dynamic> json) parse) {
  return [for (final item in jsonObjectsOf(raw)) parse(item)];
}

class PreferencesRepository {
  PreferencesRepository(this._api);

  final ApiClient _api;

  Future<NotificationPreferences> get(String installationId) async {
    final response = await _api.get<Map<String, dynamic>>(
      '/preferences',
      query: {'installationId': installationId},
    );
    final data = response.data;
    if (data == null) {
      return NotificationPreferences.empty;
    }
    return NotificationPreferences.fromJson(Map<String, dynamic>.from(data));
  }

  Future<NotificationPreferences> save(
    String installationId,
    NotificationPreferences preferences,
  ) async {
    final response = await _api.put<Map<String, dynamic>>(
      '/preferences',
      data: {'installationId': installationId, ...preferences.toJson()},
    );
    final data = response.data;
    if (data == null) {
      return preferences;
    }
    return NotificationPreferences.fromJson(Map<String, dynamic>.from(data));
  }
}
