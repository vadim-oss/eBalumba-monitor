import 'package:flutter/material.dart';

/// Neutral map colours derived from the app theme.
///
/// There is no base map imagery: the country outline sits on a plain background
/// and only official alerts and the user's selection add colour, so hazard
/// fills stay the most prominent thing on screen. The palette follows the
/// colour scheme of the app's theme (a dark one).
@immutable
class MapPalette {
  const MapPalette({
    required this.background,
    required this.land,
    required this.coastline,
    required this.regionBorder,
    required this.selectedBorder,
    required this.label,
    required this.labelHalo,
  });

  factory MapPalette.of(BuildContext context) {
    return MapPalette.fromScheme(Theme.of(context).colorScheme);
  }

  factory MapPalette.fromScheme(ColorScheme scheme) {
    return MapPalette(
      background: scheme.surfaceContainerLowest,
      land: scheme.surfaceContainerHigh,
      coastline: scheme.outline,
      regionBorder: scheme.onSurface.withValues(alpha: 0.45),
      selectedBorder: scheme.onSurface,
      label: scheme.onSurface,
      labelHalo: scheme.surfaceContainerLowest,
    );
  }

  /// Everything outside the country.
  final Color background;

  /// Country fill underneath the region polygons.
  final Color land;

  /// Country outline stroke.
  final Color coastline;

  final Color regionBorder;
  final Color selectedBorder;
  final Color label;
  final Color labelHalo;
}
