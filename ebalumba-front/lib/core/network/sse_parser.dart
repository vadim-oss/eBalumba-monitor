import 'dart:convert';

import 'package:ebalumba_front/core/network/sse_event.dart';

/// Incremental SSE frame parser. Feed complete lines (without the terminator).
class SseParser {
  String? _id;
  String? _event;
  final StringBuffer _data = StringBuffer();
  bool _hasData = false;

  SseEvent? addLine(String rawLine) {
    final line = rawLine.endsWith('\r')
        ? rawLine.substring(0, rawLine.length - 1)
        : rawLine;
    if (line.isEmpty) {
      return _dispatch();
    }
    if (line.startsWith(':')) {
      return null;
    }

    final colon = line.indexOf(':');
    final field = colon == -1 ? line : line.substring(0, colon);
    var value = colon == -1 ? '' : line.substring(colon + 1);
    if (value.startsWith(' ')) {
      value = value.substring(1);
    }

    switch (field) {
      case 'id':
        _id = value;
      case 'event':
        _event = value;
      case 'data':
        if (_hasData) {
          _data.write('\n');
        }
        _data.write(value);
        _hasData = true;
      default:
        break;
    }
    return null;
  }

  SseEvent? flush() => _dispatch();

  SseEvent? _dispatch() {
    if (!_hasData && _event == null && _id == null) {
      return null;
    }
    final event = SseEvent(
      id: _id,
      type: _event ?? 'message',
      data: _decodeData(_data.toString()),
    );
    _id = null;
    _event = null;
    _data.clear();
    _hasData = false;
    return event;
  }

  /// Every message of the backend carries a JSON object; anything else
  /// becomes an empty payload, which the handlers ignore.
  Map<String, dynamic> _decodeData(String raw) {
    if (raw.isEmpty) {
      return const {};
    }
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return Map<String, dynamic>.from(decoded);
      }
    } on FormatException {
      return const {};
    }
    return const {};
  }
}
