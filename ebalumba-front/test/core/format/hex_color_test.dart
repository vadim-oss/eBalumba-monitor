import 'dart:ui';

import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('reads #RRGGBB and #AARRGGBB', () {
    expect(tryParseHexColor('#E74C3C'), const Color(0xFFE74C3C));
    expect(tryParseHexColor('80E74C3C'), const Color(0x80E74C3C));
  });

  test('unreadable colours give null, or the unknown colour', () {
    for (final bad in ['', '#12345', '#GGGGGG', 'red', '#1234567890']) {
      expect(tryParseHexColor(bad), isNull, reason: bad);
      expect(parseHexColor(bad), unknownThreatColor, reason: bad);
    }
    expect(tryParseHexColor(unknownThreatColorHex), unknownThreatColor);
  });
}
