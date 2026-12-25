import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/application/notification_editor.dart';
import 'package:ebalumba_front/features/settings/application/settings_message.dart';
import 'package:ebalumba_front/features/settings/presentation/notification_preferences_panel.dart';
import 'package:ebalumba_front/features/settings/presentation/pinned_save_bar.dart';
import 'package:ebalumba_front/features/settings/presentation/settings_snack_bars.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class NotificationSettingsPage extends ConsumerStatefulWidget {
  const NotificationSettingsPage({super.key});

  static const route = '/settings/notifications';

  @override
  ConsumerState<NotificationSettingsPage> createState() =>
      _NotificationSettingsPageState();
}

class _NotificationSettingsPageState
    extends ConsumerState<NotificationSettingsPage> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(notificationEditorProvider.notifier).load();
    });
  }

  Future<void> _save() async {
    final saved = await ref.read(notificationEditorProvider.notifier).save();
    if (!saved || !mounted) {
      return;
    }
    showSavedSnackBar(context);
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final editor = ref.watch(notificationEditorProvider);
    ref.listen<SettingsMessage?>(
      notificationEditorProvider.select((state) => state.message),
      (previous, next) {
        if (next != null && next != previous) {
          showSettingsMessage(context, next);
        }
      },
    );
    return Scaffold(
      appBar: AppBar(title: Text(context.l10n.settingsNotificationsTitle)),
      body: editor.loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                NotificationPreferencesPanel(
                  catalog: editor.catalog,
                  preferences: editor.draft,
                  onChanged: (next) => ref
                      .read(notificationEditorProvider.notifier)
                      .update(next),
                ),
              ],
            ),
      bottomNavigationBar: PinnedSaveBar(
        label: context.l10n.commonSaveChanges,
        busy: editor.busy,
        onPressed: editor.canSave ? _save : null,
      ),
    );
  }
}
