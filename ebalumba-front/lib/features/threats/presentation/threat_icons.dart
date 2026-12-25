import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:flutter/material.dart';

/// Material icons addressed by the names the backend threat-type catalogue
/// uses in its `icon` field (`GET /catalog/threat-types`, also copied onto
/// every threat event as `display.icon`).
///
/// The catalogue is the source of truth for which icon a hazard type uses;
/// this table only turns a name into a glyph. Names it does not know render
/// as [fallbackThreatIcon], so a new catalogue icon never breaks the client.
const threatMaterialIcons = <String, IconData>{
  'air': Icons.air,
  'bolt': Icons.bolt,
  'car_crash': Icons.car_crash,
  'flood': Icons.flood,
  'groups': Icons.groups,
  'help_outline': Icons.help_outline,
  'info': Icons.info_outline,
  'local_fire_department': Icons.local_fire_department,
  'power_off': Icons.power_off,
  // Flutter's bundled Material font has no radiation symbol.
  'radiation': Icons.dangerous,
  'science': Icons.science,
  'thunderstorm': Icons.thunderstorm,
  'tornado': Icons.tornado,
  'warning': Icons.warning_amber,
};

const fallbackThreatIcon = Icons.help_outline;

/// Icon name of information events, which have no catalogue row.
const infoIconName = 'info';

IconData threatIconNamed(String? name) {
  final key = name?.trim().toLowerCase();
  return threatMaterialIcons[key] ?? fallbackThreatIcon;
}

/// Icon names of official alert types. The official alert catalogue carries
/// colour, label and priority only, so the client picks the glyph.
const officialAlertIconNames = <String, String>{
  'SEVERE_WEATHER': 'thunderstorm',
  'FLOOD': 'flood',
  'WILDFIRE': 'local_fire_department',
  'HAZMAT': 'science',
  'RADIATION': 'radiation',
  'INFO': infoIconName,
};

String officialAlertIconName(String alertType) {
  return officialAlertIconNames[alertType.trim().toUpperCase()] ?? 'warning';
}

/// A hazard glyph tinted with [color] (defaults to the ambient icon colour).
class ThreatIcon extends StatelessWidget {
  const ThreatIcon({
    super.key,
    required this.iconName,
    this.color,
    this.size = 24,
  });

  /// Uses the catalogue icon the backend attached to [event].
  ThreatIcon.forEvent(
    ThreatEvent event, {
    Key? key,
    Color? color,
    double size = 24,
  }) : this(key: key, iconName: event.icon, color: color, size: size);

  /// Catalogue icon name, e.g. `tornado` or `flood`.
  final String iconName;
  final Color? color;
  final double size;

  IconData get icon => threatIconNamed(iconName);

  @override
  Widget build(BuildContext context) {
    return Icon(icon, size: size, color: color);
  }
}
