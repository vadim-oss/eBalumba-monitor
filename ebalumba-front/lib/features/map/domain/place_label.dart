import 'dart:ui' show Rect;

class PlaceLabel {
  const PlaceLabel({
    required this.name,
    required this.longitude,
    required this.latitude,
    required this.adminLevel,
  });

  final String name;
  final double longitude;
  final double latitude;

  /// 0 for the capital, 1 for state centres, 2 for district centres (the
  /// levels present in `assets/map/arcadia_place_labels.json`).
  final int adminLevel;
}

/// Deepest [PlaceLabel.adminLevel] shown at [zoom]: the capital and state
/// centres below zoom 6, district centres from zoom 6 on.
int maxAdminLevelForZoom(double zoom) => zoom < 6 ? 1 : 2;

/// Lower admin level first (the capital, then state centres), so those win
/// the screen-space declutter.
int comparePlaceLabels(PlaceLabel left, PlaceLabel right) {
  final byLevel = left.adminLevel.compareTo(right.adminLevel);
  if (byLevel != 0) {
    return byLevel;
  }
  return left.name.compareTo(right.name);
}

List<PlaceLabel> parsePlaceLabels(Object? raw) {
  if (raw is! List) {
    throw const FormatException('Place labels JSON must be a list');
  }
  final labels = <PlaceLabel>[];
  for (final item in raw) {
    if (item is! List || item.length != 4) {
      throw const FormatException(
        'Each place label must be [name, longitude, latitude, adminLevel]',
      );
    }
    final name = item[0];
    final longitude = item[1];
    final latitude = item[2];
    final adminLevel = item[3];
    if (name is! String ||
        longitude is! num ||
        latitude is! num ||
        adminLevel is! num) {
      throw const FormatException(
        'Place label tuple types must be [String, number, number, number]',
      );
    }
    final trimmed = name.trim();
    if (trimmed.isEmpty) {
      continue;
    }
    labels.add(
      PlaceLabel(
        name: trimmed,
        longitude: longitude.toDouble(),
        latitude: latitude.toDouble(),
        adminLevel: adminLevel.round(),
      ),
    );
  }
  return labels;
}

List<PlaceLabel> labelsVisibleAtZoom({
  required List<PlaceLabel> catalog,
  required double zoom,
}) {
  final maxLevel = maxAdminLevelForZoom(zoom);
  return [
    for (final label in catalog)
      if (label.adminLevel <= maxLevel) label,
  ];
}

List<PlaceLabel> declutterPlaceLabels({
  required List<PlaceLabel> candidates,
  required Rect Function(PlaceLabel label) boundsOf,
}) {
  final ranked = [...candidates]..sort(comparePlaceLabels);
  final accepted = <PlaceLabel>[];
  final boxes = <Rect>[];
  for (final label in ranked) {
    final bounds = boundsOf(label);
    var overlaps = false;
    for (final box in boxes) {
      if (box.overlaps(bounds)) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) {
      continue;
    }
    accepted.add(label);
    boxes.add(bounds);
  }
  return accepted;
}
