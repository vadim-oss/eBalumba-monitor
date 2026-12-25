import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:flutter/material.dart';

const _messageDuration = Duration(seconds: 8);
const _infoDuration = Duration(seconds: 4);
const _warningBackground = Color(0xFF5E4B00);
const _warningForeground = Color(0xFFFFE08A);

void showSavedSnackBar(BuildContext context) {
  ScaffoldMessenger.of(
    context,
  ).showSnackBar(SnackBar(content: Text(context.l10n.commonSaved)));
}

/// Shows a settings message as a closable SnackBar. Errors and warnings get
/// their own background and stay longer so the user can read them.
void showSettingsMessage(BuildContext context, SettingsMessage message) {
  final scheme = Theme.of(context).colorScheme;
  final (background, foreground, icon) = switch (message.kind) {
    SettingsMessageKind.error => (
      scheme.errorContainer,
      scheme.onErrorContainer,
      Icons.error_outline,
    ),
    SettingsMessageKind.warning => (
      _warningBackground,
      _warningForeground,
      Icons.warning_amber_rounded,
    ),
    SettingsMessageKind.info => (
      scheme.inverseSurface,
      scheme.onInverseSurface,
      Icons.info_outline,
    ),
  };
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        key: ValueKey('settings-message-${message.id}'),
        backgroundColor: background,
        behavior: SnackBarBehavior.floating,
        showCloseIcon: true,
        closeIconColor: foreground,
        duration: message.kind == SettingsMessageKind.info
            ? _infoDuration
            : _messageDuration,
        content: Row(
          children: [
            Icon(icon, color: foreground),
            const SizedBox(width: 12),
            Expanded(
              child: Text(message.text, style: TextStyle(color: foreground)),
            ),
          ],
        ),
      ),
    );
}
