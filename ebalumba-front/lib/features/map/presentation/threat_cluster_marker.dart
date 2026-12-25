import 'package:ebalumba_front/core/format/event_time.dart';
import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/threats/domain/movement_direction.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:flutter/material.dart';

const threatClusterIconSize = 28.0 * 4 / 3;
const threatClusterCompactIconSize = threatClusterIconSize * 2 / 3;
const threatClusterHaloInset = 2.0;
const threatClusterHaloSize =
    threatClusterIconSize + 2 * threatClusterHaloInset;
const threatClusterHaloGap = 3.0;
const threatClusterShadowPad = 4.0;

bool isCompactThreatMapIcon(ThreatType type) {
  return type == ThreatType.stormWind ||
      type == ThreatType.stormTornado ||
      type == ThreatType.stormLightning ||
      type == ThreatType.stormHail;
}

double threatMapIconSizeFor(ThreatType type) {
  return isCompactThreatMapIcon(type)
      ? threatClusterCompactIconSize
      : threatClusterIconSize;
}

double threatMapHaloSizeFor(ThreatType type) {
  return threatMapIconSizeFor(type) + 2 * threatClusterHaloInset;
}

Size threatClusterMarkerSizeFor(int eventCount) {
  final padded = threatClusterHaloSize + threatClusterShadowPad;
  if (eventCount <= 1) {
    return Size(padded, padded);
  }
  final pair =
      2 * threatClusterHaloSize + threatClusterHaloGap + threatClusterShadowPad;
  if (eventCount == 2) {
    return Size(pair, padded);
  }
  return Size(pair, pair);
}

class ThreatClusterMarker extends StatelessWidget {
  const ThreatClusterMarker({super.key, required this.events});

  /// Most severe first, as [threatClustersFor] orders them.
  final List<ThreatEvent> events;

  @override
  Widget build(BuildContext context) {
    final size = threatClusterMarkerSizeFor(events.length);
    return SizedBox(
      width: size.width,
      height: size.height,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => showThreatClusterSheet(context, events),
        child: _ClusterIcons(events: events),
      ),
    );
  }
}

/// Lists [events] in their given order (most severe first).
Future<void> showThreatClusterSheet(
  BuildContext context,
  List<ThreatEvent> events,
) {
  return showModalBottomSheet<void>(
    context: context,
    builder: (context) {
      final l10n = context.l10n;
      return ListView.separated(
        shrinkWrap: true,
        padding: const EdgeInsets.symmetric(vertical: 8),
        itemCount: events.length,
        separatorBuilder: (_, __) => const Divider(height: 1),
        itemBuilder: (context, index) {
          final event = events[index];
          final direction = event.movementDirection;
          final course = direction == null
              ? null
              : l10n.movementCourse(movementDirectionApiName(direction));
          return ListTile(
            leading: ThreatIcon.forEvent(
              event,
              color: parseHexColor(event.color),
              size: 28,
            ),
            title: Text(event.title),
            subtitle: Text(
              [
                '${l10n.threatStatus(event.status.name)} · '
                    '${formatEventTime(event.lastEvidenceAt)}',
                if (course != null) course,
              ].join('\n'),
            ),
          );
        },
      );
    },
  );
}

class _ClusterIcons extends StatelessWidget {
  const _ClusterIcons({required this.events});

  final List<ThreatEvent> events;

  @override
  Widget build(BuildContext context) {
    if (events.isEmpty) {
      return const SizedBox.shrink();
    }
    if (events.length == 1) {
      return Center(child: _icon(events.first));
    }
    final visible = events.take(4).toList(growable: false);
    final extra = events.length - visible.length;
    const origin = threatClusterShadowPad / 2;
    const step = threatClusterHaloSize + threatClusterHaloGap;
    return Stack(
      clipBehavior: Clip.none,
      children: [
        for (var index = 0; index < visible.length; index++)
          Positioned(
            left: origin + (events.length == 2 ? index : index % 2) * step,
            top: events.length == 2
                ? (threatClusterMarkerSizeFor(2).height -
                          threatClusterHaloSize) /
                      2
                : origin + (index ~/ 2) * step,
            child: _icon(visible[index]),
          ),
        if (extra > 0)
          Positioned(
            right: 0,
            top: 0,
            child: DecoratedBox(
              decoration: const BoxDecoration(
                color: Color(0xE60B1C2C),
                shape: BoxShape.circle,
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                child: Text(
                  '+$extra',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 9,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _icon(ThreatEvent event) {
    final direction = event.movementDirection;
    return ThreatMapHalo(
      threatType: event.threatType,
      iconName: event.icon,
      color: parseHexColor(event.color),
      angleRadians: direction == null
          ? null
          : movementDirectionRotationRadians(direction),
    );
  }
}

/// One hazard on the map: an upright catalogue glyph in a dark disc, plus a
/// heading arrow on the rim when the hazard reports a movement direction.
class ThreatMapHalo extends StatelessWidget {
  const ThreatMapHalo({
    super.key,
    required this.threatType,
    required this.iconName,
    required this.color,
    this.angleRadians,
  });

  final ThreatType threatType;
  final String iconName;
  final Color color;

  /// Clockwise from geographic north; null when the hazard is not moving.
  final double? angleRadians;

  @override
  Widget build(BuildContext context) {
    final iconSize = threatMapIconSizeFor(threatType);
    final haloSize = threatMapHaloSizeFor(threatType);
    return SizedBox(
      width: threatClusterHaloSize,
      height: threatClusterHaloSize,
      child: Stack(
        alignment: Alignment.center,
        children: [
          DecoratedBox(
            decoration: BoxDecoration(
              color: const Color(0x990B1C2C),
              shape: BoxShape.circle,
              border: Border.all(color: const Color(0xBFFFFFFF), width: 2),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x4D000000),
                  blurRadius: 4,
                  offset: Offset(0, 1),
                ),
              ],
            ),
            child: SizedBox(
              width: haloSize,
              height: haloSize,
              child: Center(
                child: ThreatIcon(
                  iconName: iconName,
                  color: color,
                  size: iconSize,
                ),
              ),
            ),
          ),
          if (angleRadians != null)
            ThreatHeadingArrow(
              angleRadians: angleRadians!,
              color: color,
              diameter: haloSize,
            ),
        ],
      ),
    );
  }
}

/// Small arrow on the halo rim pointing where the hazard is heading.
class ThreatHeadingArrow extends StatelessWidget {
  const ThreatHeadingArrow({
    super.key,
    required this.angleRadians,
    required this.color,
    required this.diameter,
  });

  static const arrowSize = 13.0;

  final double angleRadians;
  final Color color;
  final double diameter;

  @override
  Widget build(BuildContext context) {
    return Transform.rotate(
      angle: angleRadians,
      alignment: Alignment.center,
      child: SizedBox.square(
        dimension: diameter + arrowSize / 2,
        child: Align(
          alignment: Alignment.topCenter,
          child: Icon(
            Icons.navigation,
            size: arrowSize,
            color: color,
            shadows: const [Shadow(color: Color(0xCC000000), blurRadius: 2)],
          ),
        ),
      ),
    );
  }
}
