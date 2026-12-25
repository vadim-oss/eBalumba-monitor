import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/json/json_values.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';

/// One structured item of an information event: what the line shown and
/// spoken for it is made of.
class InfoEventItem {
  const InfoEventItem({
    required this.mentionedModels,
    this.threatType,
    this.evidenceText,
  });

  final ThreatType? threatType;
  final List<String> mentionedModels;
  final String? evidenceText;

  factory InfoEventItem.fromJson(Map<String, dynamic> json) {
    final threatTypeRaw = json['threatType']?.toString();
    return InfoEventItem(
      threatType: threatTypeRaw == null || threatTypeRaw.isEmpty
          ? null
          : threatTypeFromString(threatTypeRaw),
      mentionedModels: [
        for (final item in asJsonList(json['mentionedModels']))
          if (item != null && item.toString().trim().isNotEmpty)
            item.toString().trim(),
      ],
      evidenceText: json['evidenceText']?.toString(),
    );
  }
}

class InfoEvent {
  const InfoEvent({
    required this.id,
    required this.version,
    required this.status,
    required this.horizon,
    required this.scopeType,
    required this.lastEvidenceAt,
    required this.expiresAt,
    required this.items,
    this.summary,
    this.countryName,
    this.stateName,
  });

  final String id;
  final int version;
  final InfoEventStatus status;
  final InfoHorizon horizon;
  final ThreatScope scopeType;
  final String? summary;
  final DateTime lastEvidenceAt;
  final DateTime expiresAt;
  final String? countryName;
  final String? stateName;
  final List<InfoEventItem> items;

  String get regionName {
    if (scopeType == ThreatScope.country) {
      return countryName ?? '';
    }
    return stateName ?? countryName ?? '';
  }

  /// One line per item: the hazard type (named by [threatTypeLabel]), the
  /// mentioned models and the evidence text. Items without text are left out.
  List<String> itemLabels(String Function(ThreatType type) threatTypeLabel) {
    return [
      for (final item in items)
        [
          if (item.threatType != null) threatTypeLabel(item.threatType!),
          ...item.mentionedModels,
          if (item.evidenceText != null && item.evidenceText!.trim().isNotEmpty)
            item.evidenceText!.trim(),
        ].join(' · '),
    ].where((label) => label.isNotEmpty).toList();
  }

  /// Summary, or the item labels when there is no summary; null when the
  /// event carries no text at all.
  String? speechText(String Function(ThreatType type) threatTypeLabel) {
    final text = summary?.trim();
    if (text != null && text.isNotEmpty) {
      return text;
    }
    final labels = itemLabels(threatTypeLabel);
    if (labels.isNotEmpty) {
      return labels.join('. ');
    }
    return null;
  }

  /// Null (and a log line) for an item that cannot be read, for example one
  /// without valid `lastEvidenceAt` / `expiresAt` timestamps.
  static InfoEvent? tryFromJson(Map<String, dynamic> json) {
    return guardSync(() => InfoEvent.fromJson(json), fallback: null);
  }

  factory InfoEvent.fromJson(Map<String, dynamic> json) {
    final region = asJsonMap(json['region']);
    return InfoEvent(
      id: json['id']?.toString() ?? '',
      version: asInt(json['version']) ?? 1,
      status: infoEventStatusFromString(json['status']?.toString()),
      horizon: infoHorizonFromString(json['horizon']?.toString()),
      scopeType: threatScopeFromString(json['scopeType']?.toString()),
      summary: json['summary']?.toString(),
      lastEvidenceAt: requireDateTime(json['lastEvidenceAt'], 'lastEvidenceAt'),
      expiresAt: requireDateTime(json['expiresAt'], 'expiresAt'),
      countryName: region['countryName']?.toString(),
      stateName: region['stateName']?.toString(),
      items: [
        for (final item in jsonObjectsOf(json['items']))
          InfoEventItem.fromJson(item),
      ],
    );
  }
}
