import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_level.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:flutter/material.dart';

class NotificationPreferencesPanel extends StatelessWidget {
  const NotificationPreferencesPanel({
    super.key,
    required this.catalog,
    required this.preferences,
    required this.onChanged,
  });

  final List<ThreatTypeConfig> catalog;
  final NotificationPreferences preferences;
  final ValueChanged<NotificationPreferences> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final titleStyle = Theme.of(context).textTheme.titleMedium;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(l10n.preferencesOfficialAlerts, style: titleStyle),
        const SizedBox(height: 8),
        _OfficialRow(
          label: l10n.preferencesRedLevel,
          value: preferences.officialFor(officialAlertLevelRed),
          onChanged: (next) => onChanged(
            preferences.copyWith(
              officialAlertLevels: [
                next,
                preferences.officialFor(officialAlertLevelYellow),
              ],
            ),
          ),
        ),
        _OfficialRow(
          label: l10n.preferencesYellowLevel,
          value: preferences.officialFor(officialAlertLevelYellow),
          onChanged: (next) => onChanged(
            preferences.copyWith(
              officialAlertLevels: [
                preferences.officialFor(officialAlertLevelRed),
                next,
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Text(l10n.preferencesHazards, style: titleStyle),
        const SizedBox(height: 8),
        for (final type in catalog)
          _ThreatRow(
            config: type,
            value: preferences.threatFor(threatTypeFromString(type.id)),
            onChanged: (next) => onChanged(
              preferences.copyWith(
                threatTypes: _replaceThreat(preferences.threatTypes, next),
              ),
            ),
          ),
        const SizedBox(height: 8),
        _InfoRow(
          value: preferences.signalFor(SignalKind.info),
          onChanged: (next) =>
              onChanged(preferences.copyWith(signalKinds: [next])),
        ),
      ],
    );
  }
}

/// [items] with the entry of [next]'s hazard type replaced in place, so the
/// list keeps its order and switching a chip off and on again restores an
/// equal list. A type missing from [items] is added at the end.
List<ThreatPreference> _replaceThreat(
  List<ThreatPreference> items,
  ThreatPreference next,
) {
  final index = items.indexWhere((item) => item.threatType == next.threatType);
  if (index < 0) {
    return [...items, next];
  }
  return [...items]..[index] = next;
}

class _OfficialRow extends StatelessWidget {
  const _OfficialRow({
    required this.label,
    required this.value,
    required this.onChanged,
  });

  final String label;
  final OfficialAlertLevelPreference value;
  final ValueChanged<OfficialAlertLevelPreference> onChanged;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label),
          Wrap(
            spacing: 4,
            children: [
              FilterChip(
                label: Text(context.l10n.preferencesVoice),
                selected: value.textToSpeech,
                onSelected: (selected) =>
                    onChanged(value.copyWith(textToSpeech: selected)),
              ),
              FilterChip(
                label: Text(context.l10n.preferencesSound),
                selected: value.soundEnabled,
                onSelected: (selected) =>
                    onChanged(value.copyWith(soundEnabled: selected)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _ThreatRow extends StatelessWidget {
  const _ThreatRow({
    required this.config,
    required this.value,
    required this.onChanged,
  });

  final ThreatTypeConfig config;
  final ThreatPreference value;
  final ValueChanged<ThreatPreference> onChanged;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              ThreatIcon(
                iconName: config.icon,
                size: 20,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(width: 8),
              Expanded(child: Text(config.displayName)),
            ],
          ),
          Wrap(
            spacing: 4,
            children: [
              FilterChip(
                label: Text(context.l10n.preferencesScreen),
                selected: value.displayEnabled,
                onSelected: (selected) =>
                    onChanged(value.copyWith(displayEnabled: selected)),
              ),
              FilterChip(
                label: Text(context.l10n.preferencesVoice),
                selected: value.textToSpeech,
                onSelected: (selected) =>
                    onChanged(value.copyWith(textToSpeech: selected)),
              ),
              FilterChip(
                label: Text(context.l10n.preferencesSound),
                selected: value.soundEnabled,
                onSelected: (selected) =>
                    onChanged(value.copyWith(soundEnabled: selected)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.value, required this.onChanged});

  final SignalKindPreference value;
  final ValueChanged<SignalKindPreference> onChanged;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              ThreatIcon(
                iconName: infoIconName,
                size: 20,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(width: 8),
              Expanded(child: Text(context.l10n.preferencesInformation)),
            ],
          ),
          Wrap(
            spacing: 4,
            children: [
              FilterChip(
                label: Text(context.l10n.preferencesScreen),
                selected: value.displayEnabled,
                onSelected: (selected) =>
                    onChanged(value.copyWith(displayEnabled: selected)),
              ),
              FilterChip(
                label: Text(context.l10n.preferencesVoice),
                selected: value.textToSpeech,
                onSelected: (selected) =>
                    onChanged(value.copyWith(textToSpeech: selected)),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
