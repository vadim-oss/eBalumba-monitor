import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/threats/domain/info_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:flutter/material.dart';

class ThreatPanel extends StatelessWidget {
  const ThreatPanel({
    super.key,
    required this.events,
    required this.threatTypeLabel,
    this.infoEvents = const [],
    this.hasOfficialAlert = false,
  });

  final List<ThreatEvent> events;
  final List<InfoEvent> infoEvents;
  final bool hasOfficialAlert;

  /// Catalogue name of a hazard type, for information items.
  final String Function(ThreatType type) threatTypeLabel;

  @override
  Widget build(BuildContext context) {
    final nationwide = [
      for (final event in events)
        if (event.isNationwide) event,
    ];
    final local = [
      for (final event in events)
        if (!event.isNationwide) event,
    ];
    final shortInfo = [
      for (final event in infoEvents)
        if (event.horizon == InfoHorizon.shortLived) event,
    ];
    final longInfo = [
      for (final event in infoEvents)
        if (event.horizon == InfoHorizon.longLived) event,
    ];
    if (events.isEmpty && infoEvents.isEmpty) {
      if (hasOfficialAlert) {
        return ListView(physics: const AlwaysScrollableScrollPhysics());
      }
      return Center(child: Text(context.l10n.threatsEmpty));
    }

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      children: [
        if (nationwide.isNotEmpty)
          _SectionHeader(title: context.l10n.threatsNationwide),
        for (final event in nationwide) _ThreatTile(event: event),
        for (final event in local) _ThreatTile(event: event),
        if (shortInfo.isNotEmpty)
          _SectionHeader(title: context.l10n.infoShortLived),
        for (final event in shortInfo)
          _InfoTile(event: event, threatTypeLabel: threatTypeLabel),
        if (longInfo.isNotEmpty)
          _SectionHeader(title: context.l10n.infoLongLived),
        for (final event in longInfo)
          _InfoTile(event: event, threatTypeLabel: threatTypeLabel),
      ],
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
      child: Text(title, style: Theme.of(context).textTheme.titleSmall),
    );
  }
}

class _ThreatTile extends StatelessWidget {
  const _ThreatTile({required this.event});

  final ThreatEvent event;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: ThreatIcon.forEvent(
        event,
        color: parseHexColor(event.color),
        size: 28,
      ),
      title: Text(event.title),
      subtitle: Text(
        '${event.regionName} · ${formatEventTime(event.lastEvidenceAt)}',
      ),
    );
  }
}

class _InfoTile extends StatelessWidget {
  const _InfoTile({required this.event, required this.threatTypeLabel});

  final InfoEvent event;
  final String Function(ThreatType type) threatTypeLabel;

  @override
  Widget build(BuildContext context) {
    final itemLabels = event.itemLabels(threatTypeLabel);
    return ListTile(
      leading: const ThreatIcon(iconName: infoIconName, size: 28),
      title: Text(
        event.summary?.trim().isNotEmpty == true
            ? event.summary!
            : (itemLabels.isNotEmpty
                  ? itemLabels.first
                  : context.l10n.infoMessageFallback),
        maxLines: 3,
        overflow: TextOverflow.ellipsis,
      ),
      subtitle: Text(
        [
          event.regionName,
          if (itemLabels.length > 1) itemLabels.skip(1).join(' · '),
          formatEventTime(event.lastEvidenceAt),
        ].where((part) => part.trim().isNotEmpty).join(' · '),
      ),
    );
  }
}

class ThreatPanelError extends StatelessWidget {
  const ThreatPanelError({
    super.key,
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          message,
          style: TextStyle(color: Theme.of(context).colorScheme.error),
        ),
        const SizedBox(height: 12),
        FilledButton(onPressed: onRetry, child: Text(context.l10n.commonRetry)),
      ],
    );
  }
}
