import 'dart:convert';

import 'package:ebalumba_front/features/map/domain/place_label.dart';
import 'package:flutter/services.dart';

/// State and district centre labels bundled with the app (produced together with the
/// country outline).
class PlaceLabelsCatalog {
  PlaceLabelsCatalog._();

  static const assetPath = 'assets/map/arcadia_place_labels.json';
  static List<PlaceLabel>? _cached;

  static Future<List<PlaceLabel>> load() async {
    final cached = _cached;
    if (cached != null) {
      return cached;
    }
    final raw = await rootBundle.loadString(assetPath);
    final parsed = parsePlaceLabels(jsonDecode(raw));
    _cached = parsed;
    return parsed;
  }
}
