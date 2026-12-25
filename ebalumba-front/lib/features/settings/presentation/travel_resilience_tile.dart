import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/application/region_settings_notifier.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Optional step that lowers the chance the system stops travel mode.
/// Nothing here is required for the mode to work.
class TravelResilienceTile extends ConsumerWidget {
  const TravelResilienceTile({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final notifier = ref.read(regionSettingsProvider.notifier);
    return ExpansionTile(
      key: const Key('travel-resilience'),
      tilePadding: EdgeInsets.zero,
      childrenPadding: const EdgeInsets.only(bottom: 8),
      expandedCrossAxisAlignment: CrossAxisAlignment.start,
      title: Text(l10n.travelResilienceTitle),
      subtitle: Text(l10n.travelResilienceOptional),
      children: [
        Text(l10n.travelResilienceBody),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            OutlinedButton(
              onPressed: notifier.openBatterySettings,
              child: Text(l10n.travelResilienceBattery),
            ),
            OutlinedButton(
              onPressed: notifier.openAppSettings,
              child: Text(l10n.travelResilienceAppSettings),
            ),
          ],
        ),
      ],
    );
  }
}
