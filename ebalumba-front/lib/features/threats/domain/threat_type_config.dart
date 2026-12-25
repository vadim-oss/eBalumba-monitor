import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';

/// One hazard type of `GET /catalog/threat-types`.
class ThreatTypeConfig {
  const ThreatTypeConfig({
    required this.id,
    required this.displayName,
    required this.icon,
    required this.speechLabel,
    this.severity = 0,
  });

  final String id;
  final String displayName;

  /// Material icon name.
  final String icon;

  /// Phrase used by text-to-speech for this type.
  final String speechLabel;

  /// Higher value = more severe; orders the hazards of one map marker.
  final int severity;

  factory ThreatTypeConfig.fromJson(Map<String, dynamic> json) {
    final id = json['id']?.toString() ?? '';
    return ThreatTypeConfig(
      id: id,
      displayName: json['displayName']?.toString() ?? id,
      icon: json['icon']?.toString() ?? 'unknown',
      speechLabel: json['speechLabel']?.toString() ?? '',
      severity: asInt(json['severity']) ?? 0,
    );
  }
}

/// Catalogue entry of [type]; null when the catalogue has none.
ThreatTypeConfig? threatTypeConfigFor(
  List<ThreatTypeConfig> catalog,
  ThreatType type,
) {
  final id = threatTypeApiName(type);
  for (final item in catalog) {
    if (item.id == id) {
      return item;
    }
  }
  return null;
}

/// Display name of [type] from the catalogue; [fallback] (a localized
/// generic name) while the catalogue is not loaded or lacks the type.
String threatTypeLabel(
  List<ThreatTypeConfig> catalog,
  ThreatType type, {
  required String fallback,
}) {
  return threatTypeConfigFor(catalog, type)?.displayName ?? fallback;
}

/// Spoken name of [type]: the catalogue's speech label, else its display
/// name, else [fallback].
String threatTypeSpeechLabel(
  List<ThreatTypeConfig> catalog,
  ThreatType type, {
  required String fallback,
}) {
  final config = threatTypeConfigFor(catalog, type);
  if (config == null) {
    return fallback;
  }
  return config.speechLabel.isNotEmpty
      ? config.speechLabel
      : config.displayName;
}

/// Severity of [type] from the catalogue; 0 while the catalogue is not
/// loaded or lacks the type.
int threatTypeSeverity(List<ThreatTypeConfig> catalog, ThreatType type) {
  return threatTypeConfigFor(catalog, type)?.severity ?? 0;
}
