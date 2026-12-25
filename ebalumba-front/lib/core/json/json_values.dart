/// Integer of a JSON value that may arrive as a number or a numeric string;
/// null for anything else.
int? asInt(Object? value) {
  if (value is int) {
    return value;
  }
  if (value is num) {
    return value.toInt();
  }
  return int.tryParse(value?.toString() ?? '');
}

/// Timestamp of a required JSON field; throws [FormatException] when it is
/// missing or not an ISO 8601 date, so the item is skipped by the caller
/// instead of being dated "now".
DateTime requireDateTime(Object? value, String field) {
  final parsed = DateTime.tryParse(value?.toString() ?? '');
  if (parsed == null) {
    throw FormatException('missing or invalid $field', value);
  }
  return parsed;
}

/// A JSON object as a string-keyed map; empty for anything else.
Map<String, dynamic> asJsonMap(Object? value) {
  if (value is Map<String, dynamic>) {
    return value;
  }
  if (value is Map) {
    return Map<String, dynamic>.from(value);
  }
  return {};
}

/// A JSON array; empty for anything else.
List<Object?> asJsonList(Object? value) {
  return value is List ? value : const [];
}

/// The objects of a JSON array as string-keyed maps; other entries and
/// anything that is not an array give nothing.
List<Map<String, dynamic>> jsonObjectsOf(Object? value) {
  return [
    for (final item in asJsonList(value))
      if (item is Map) asJsonMap(item),
  ];
}
