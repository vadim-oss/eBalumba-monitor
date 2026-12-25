enum SettingsMessageKind { info, warning, error }

/// One-shot message for a settings screen. Each new message gets a new [id],
/// so the same text shown twice is still delivered twice.
class SettingsMessage {
  const SettingsMessage({
    required this.id,
    required this.kind,
    required this.text,
  });

  final int id;
  final SettingsMessageKind kind;
  final String text;

  @override
  bool operator ==(Object other) =>
      other is SettingsMessage &&
      other.id == id &&
      other.kind == kind &&
      other.text == text;

  @override
  int get hashCode => Object.hash(id, kind, text);
}

/// Issues [SettingsMessage] values with increasing ids.
class SettingsMessageSequence {
  var _next = 0;

  SettingsMessage error(String text) => _make(SettingsMessageKind.error, text);

  SettingsMessage warning(String text) =>
      _make(SettingsMessageKind.warning, text);

  SettingsMessage info(String text) => _make(SettingsMessageKind.info, text);

  SettingsMessage _make(SettingsMessageKind kind, String text) {
    _next += 1;
    return SettingsMessage(id: _next, kind: kind, text: text);
  }
}
