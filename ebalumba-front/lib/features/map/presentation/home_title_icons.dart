import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/features/threats/domain/official_alert_catalog.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:flutter/material.dart';

/// `Title · Region`, or the title alone when the event has no region name.
String nationwideThreatTooltip(ThreatEvent event) {
  final region = event.regionName.trim();
  return region.isEmpty ? event.title : '${event.title} · $region';
}

class NationwideThreatIcons extends StatelessWidget {
  const NationwideThreatIcons({super.key, required this.events});

  final List<ThreatEvent> events;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var index = 0; index < events.length; index++) ...[
          if (index > 0) const SizedBox(width: 8),
          Tooltip(
            message: nationwideThreatTooltip(events[index]),
            child: ThreatIcon.forEvent(
              events[index],
              color: parseHexColor(events[index].color),
              size: 28,
            ),
          ),
        ],
      ],
    );
  }
}

class OfficialAlertTitleIcons extends StatelessWidget {
  const OfficialAlertTitleIcons({
    super.key,
    required this.types,
    required this.catalog,
  });

  static const double _iconSize = 36;

  final List<String> types;
  final OfficialAlertCatalog catalog;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        for (var index = 0; index < types.length; index++) ...[
          if (index > 0) const SizedBox(width: 8),
          Tooltip(
            message: officialAlertLabel(types[index], catalog: catalog),
            child: ThreatIcon(
              iconName: officialAlertIconName(types[index]),
              color: parseHexColor(
                officialAlertColorHex(types[index], catalog: catalog),
              ),
              size: _iconSize,
            ),
          ),
        ],
      ],
    );
  }
}
