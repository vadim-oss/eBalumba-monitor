import 'package:ebalumba_front/core/format/hex_color.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:flutter/material.dart';

String impreciseThreatChipLabel(ThreatEvent event) {
  if (event.regionName.isEmpty) {
    return event.title;
  }
  return '${event.title} · ${event.regionName}';
}

class ImpreciseThreatOverlay extends StatelessWidget {
  const ImpreciseThreatOverlay({super.key, required this.events});

  final List<ThreatEvent> events;

  @override
  Widget build(BuildContext context) {
    final imprecise = [
      for (final event in events)
        if (!event.hasMapMarker && !event.isNationwide) event,
    ];
    if (imprecise.isEmpty) {
      return const SizedBox.shrink();
    }

    return Align(
      alignment: Alignment.topLeft,
      child: SafeArea(
        child: IgnorePointer(
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * 0.84,
            ),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(8, 8, 8, 0),
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final event in imprecise)
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: MediaQuery.sizeOf(context).width * 0.84 - 16,
                      ),
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: const Color(
                            0xFF0B1C2C,
                          ).withValues(alpha: 0.38),
                          borderRadius: BorderRadius.circular(20),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.28),
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(8, 5, 10, 5),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              ThreatIcon.forEvent(
                                event,
                                color: parseHexColor(event.color),
                                size: 18,
                              ),
                              const SizedBox(width: 6),
                              Flexible(
                                child: Text(
                                  impreciseThreatChipLabel(event),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context).textTheme.labelLarge
                                      ?.copyWith(
                                        color: Colors.white,
                                        shadows: const [
                                          Shadow(
                                            color: Color(0xCC000000),
                                            blurRadius: 4,
                                          ),
                                        ],
                                      ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
