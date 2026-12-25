import 'dart:ui';

/// Colour of a hazard or official alert whose colour is missing or cannot be
/// read.
const unknownThreatColorHex = '#95A5A6';
const unknownThreatColor = Color(0xFF95A5A6);

/// Reads `#RRGGBB` or `#AARRGGBB` (the `#` is optional); null for anything
/// else.
Color? tryParseHexColor(String hex) {
  final normalized = hex.trim().replaceFirst('#', '');
  final argb = switch (normalized.length) {
    6 => 'FF$normalized',
    8 => normalized,
    _ => null,
  };
  if (argb == null) {
    return null;
  }
  final value = int.tryParse(argb, radix: 16);
  return value == null ? null : Color(value);
}

/// [tryParseHexColor] with [unknownThreatColor] for unreadable values.
Color parseHexColor(String hex) => tryParseHexColor(hex) ?? unknownThreatColor;
