/// Normalized home-map height and whether the map is collapsed.
///
/// [heightFraction] is a share of the space above the drag handle, not pixels.
class MapLayoutPreference {
  const MapLayoutPreference({
    required this.heightFraction,
    required this.collapsed,
  });

  static const defaultHeightFraction = 2 / 3;

  static const fallback = MapLayoutPreference(
    heightFraction: defaultHeightFraction,
    collapsed: false,
  );

  final double heightFraction;
  final bool collapsed;

  MapLayoutPreference copyWith({double? heightFraction, bool? collapsed}) {
    return MapLayoutPreference(
      heightFraction: heightFraction ?? this.heightFraction,
      collapsed: collapsed ?? this.collapsed,
    );
  }
}

/// The stored height: a finite fraction in `(0, 1]`; null for anything else.
double? parseMapHeightFraction(Object? raw) {
  if (raw is! num) {
    return null;
  }
  final value = raw.toDouble();
  if (!value.isFinite || value <= 0 || value > 1) {
    return null;
  }
  return value;
}

/// The stored collapsed flag; null when it is not a bool.
bool? parseMapCollapsed(Object? raw) => raw is bool ? raw : null;

void validateMapHeightFraction(double value) {
  if (parseMapHeightFraction(value) == null) {
    throw ArgumentError.value(
      value,
      'heightFraction',
      'Expected a finite fraction in (0, 1]',
    );
  }
}
