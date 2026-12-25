import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/application/hazard_notification_setting.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/presentation/notification_settings_page.dart';
import 'package:ebalumba_front/features/settings/presentation/region_settings_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

class SettingsPage extends ConsumerStatefulWidget {
  const SettingsPage({super.key});

  static const route = '/settings';

  @override
  ConsumerState<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends ConsumerState<SettingsPage> {
  // Saved changes reach the home screen through savedRegionProvider,
  // so this page does not pass a result back.
  Future<void> _open(String route) async {
    await Navigator.of(context).pushNamed(route);
    if (!mounted) {
      return;
    }
    ref.invalidate(settingsSummaryProvider);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final summary = ref.watch(settingsSummaryProvider);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.settingsTitle)),
      body: summary.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => _SummaryError(
          message: settingsErrorText(
            l10n,
            error,
            fallback: l10n.settingsLoadFailed,
          ),
          onRetry: () => ref.invalidate(settingsSummaryProvider),
        ),
        data: (value) => ListView(
          children: [
            ListTile(
              title: Text(l10n.settingsRegionTitle),
              subtitle: Text(
                '${territoryLabel(l10n, stateName: value.stateName, communityName: value.communityName)}\n'
                '${locationModeLabel(l10n, value.locationMode)}',
              ),
              isThreeLine: true,
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _open(RegionSettingsPage.route),
            ),
            ListTile(
              title: Text(l10n.settingsNotificationsTitle),
              subtitle: Text(l10n.settingsNotificationsSummary),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _open(NotificationSettingsPage.route),
            ),
            const HazardNotificationTile(),
          ],
        ),
      ),
    );
  }
}

/// Device switch for hazard system notifications; hidden where the platform
/// has none. Saved at once, unlike the server-side preferences.
class HazardNotificationTile extends ConsumerWidget {
  const HazardNotificationTile({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final setting = ref.watch(hazardNotificationSettingProvider).valueOrNull;
    if (setting == null || !setting.supported) {
      return const SizedBox.shrink();
    }
    return SwitchListTile(
      key: const Key('hazard-notifications'),
      title: Text(l10n.settingsSystemNotificationsTitle),
      subtitle: Text(
        setting.blocked
            ? l10n.settingsSystemNotificationsBlocked
            : l10n.settingsSystemNotificationsSummary,
      ),
      value: setting.enabled,
      onChanged: (value) => ref
          .read(hazardNotificationSettingProvider.notifier)
          .setEnabled(value),
    );
  }
}

class _SummaryError extends StatelessWidget {
  const _SummaryError({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(message, textAlign: TextAlign.center),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: onRetry,
              child: Text(context.l10n.commonRetry),
            ),
          ],
        ),
      ),
    );
  }
}
