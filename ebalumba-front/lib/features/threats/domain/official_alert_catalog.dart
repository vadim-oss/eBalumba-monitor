import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/core/json/json_values.dart';

/// Catalog entry from `GET /official-alerts/current` (`catalog[]`).
/// Backend is the source of truth for color, label and priority.
class OfficialAlertCatalogItem {
  const OfficialAlertCatalogItem({
    required this.type,
    required this.color,
    required this.label,
    required this.priority,
  });

  final String type;
  final String color;
  final String label;

  /// Lower value = higher priority (0 is highest).
  final int priority;

  factory OfficialAlertCatalogItem.fromJson(Map<String, dynamic> json) {
    final type = (json['type']?.toString() ?? 'UNKNOWN').toUpperCase();
    final priority = asInt(json['priority']) ?? unknownOfficialAlertPriority;
    return OfficialAlertCatalogItem(
      type: type,
      color: json['color']?.toString() ?? unknownThreatColorHex,
      label: json['label']?.toString() ?? type,
      priority: priority,
    );
  }
}

typedef OfficialAlertCatalog = Map<String, OfficialAlertCatalogItem>;

OfficialAlertCatalog parseOfficialAlertCatalog(Object? raw) {
  if (raw is! List) {
    return const {};
  }
  final catalog = <String, OfficialAlertCatalogItem>{};
  for (final item in raw.whereType<Map>()) {
    final entry = OfficialAlertCatalogItem.fromJson(
      Map<String, dynamic>.from(item),
    );
    if (entry.type.isEmpty) {
      continue;
    }
    catalog[entry.type] = entry;
  }
  return catalog;
}

/// Priority of a type the catalogue lacks: below every listed type.
const unknownOfficialAlertPriority = 1 << 20;

int officialAlertPriorityRank(
  String alertType, {
  OfficialAlertCatalog catalog = const {},
}) {
  final item = catalog[alertType.toUpperCase()];
  if (item != null) {
    return item.priority;
  }
  // No catalogue yet (before the first resync) or an unlisted type.
  return unknownOfficialAlertPriority;
}

String officialAlertColorHex(
  String alertType, {
  OfficialAlertCatalog catalog = const {},
  String fallback = unknownThreatColorHex,
}) {
  return catalog[alertType.toUpperCase()]?.color ?? fallback;
}

String officialAlertLabel(
  String alertType, {
  OfficialAlertCatalog catalog = const {},
}) {
  final normalized = alertType.toUpperCase();
  return catalog[normalized]?.label ?? normalized;
}
