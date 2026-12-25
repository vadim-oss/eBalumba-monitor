import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster_marker.dart';
import 'package:ebalumba_front/features/threats/domain/movement_direction.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:ebalumba_front/features/threats/presentation/threat_icons.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

ThreatEvent _event({
  required String id,
  required String title,
  required ThreatType type,
  String icon = 'air',
  String? communityId = 'c1',
  DateTime? lastEvidenceAt,
  MovementDirection? movementDirection,
}) {
  return ThreatEvent(
    id: id,
    version: 1,
    threatType: type,
    status: ThreatStatus.active,
    title: title,
    icon: icon,
    color: '#E74C3C',
    speechLabel: title,
    regionName: 'Riverton',
    lastEvidenceAt: lastEvidenceAt ?? DateTime.utc(2026, 9, 6),
    communityId: communityId,
    movementDirection: movementDirection,
  );
}

final _severityEvents = [
  _event(id: 'wind', title: 'Strong wind', type: ThreatType.stormWind),
  _event(
    id: 'flash',
    title: 'Flash flood',
    type: ThreatType.floodFlash,
    icon: 'flood',
  ),
  _event(
    id: 'other',
    title: 'Other community',
    type: ThreatType.stormWind,
    communityId: 'c2',
  ),
];

const _riverton = [
  AdminRegion(
    id: 'c1',
    name: 'Riverton',
    type: 'community',
    center: LatLng(46.3, -26.65),
  ),
];

Widget _app(Widget body) {
  return MaterialApp(
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(body: body),
  );
}

Finder _inMarker(Finder matching) {
  return find.descendant(
    of: find.byType(ThreatClusterMarker),
    matching: matching,
  );
}

void main() {
  test('two events in one community become one cluster sorted by severity', () {
    List<ThreatCluster> clustersWith({
      required int windSeverity,
      required int flashSeverity,
    }) {
      return threatClustersFor(
        _severityEvents,
        _riverton,
        catalog: [
          ThreatTypeConfig(
            id: 'STORM_WIND',
            displayName: 'Strong wind',
            icon: 'air',
            speechLabel: 'wind',
            severity: windSeverity,
          ),
          ThreatTypeConfig(
            id: 'FLOOD_FLASH',
            displayName: 'Flash flood',
            icon: 'flood',
            speechLabel: 'flash flood',
            severity: flashSeverity,
          ),
        ],
      );
    }

    final clusters = clustersWith(windSeverity: 80, flashSeverity: 95);
    expect(clusters, hasLength(1));
    expect(clusters.single.events.map((event) => event.title), [
      'Flash flood',
      'Strong wind',
    ]);

    final reversed = clustersWith(windSeverity: 95, flashSeverity: 80);
    expect(reversed.single.events.map((event) => event.title), [
      'Strong wind',
      'Flash flood',
    ]);
  });

  testWidgets(
    'two events of one community share one marker and open a two-item sheet',
    (tester) async {
      final events = [
        _event(id: 'wind', title: 'Strong wind', type: ThreatType.stormWind),
        _event(
          id: 'flash',
          title: 'Flash flood',
          type: ThreatType.floodFlash,
          icon: 'flood',
        ),
      ];

      await tester.pumpWidget(
        _app(Center(child: ThreatClusterMarker(events: events))),
      );

      expect(find.byType(ThreatClusterMarker), findsOneWidget);
      await tester.tap(find.byType(ThreatClusterMarker));
      await tester.pumpAndSettle();

      expect(find.text('Flash flood'), findsOneWidget);
      expect(find.text('Strong wind'), findsOneWidget);
      expect(find.textContaining('Active'), findsNWidgets(2));
    },
  );

  testWidgets('each clustered hazard gets a heading arrow for its direction', (
    tester,
  ) async {
    final events = [
      _event(
        id: 'west',
        title: 'Wind moving west',
        type: ThreatType.stormWind,
        movementDirection: MovementDirection.west,
      ),
      _event(
        id: 'south',
        title: 'Flood moving south',
        type: ThreatType.flood,
        icon: 'flood',
        movementDirection: MovementDirection.south,
      ),
    ];

    await tester.pumpWidget(
      _app(Center(child: ThreatClusterMarker(events: events))),
    );

    expect(
      tester.getSize(find.byType(ThreatClusterMarker)),
      threatClusterMarkerSizeFor(2),
    );
    expect(
      threatClusterMarkerSizeFor(2).width,
      greaterThanOrEqualTo(2 * threatClusterHaloSize),
    );
    final arrows = tester
        .widgetList<ThreatHeadingArrow>(find.byType(ThreatHeadingArrow))
        .toList();
    expect(arrows, hasLength(2));
    expect(arrows.map((arrow) => arrow.angleRadians).toSet(), {
      movementDirectionRotationRadians(MovementDirection.west),
      movementDirectionRotationRadians(MovementDirection.south),
    });

    await tester.tap(find.byType(ThreatClusterMarker));
    await tester.pumpAndSettle();
    expect(find.textContaining('Heading west'), findsOneWidget);
    expect(find.textContaining('Heading south'), findsOneWidget);
  });

  testWidgets('null direction draws no heading arrow and omits course text', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        Center(
          child: ThreatClusterMarker(
            events: [
              _event(
                id: 'wind',
                title: 'Strong wind',
                type: ThreatType.stormWind,
              ),
            ],
          ),
        ),
      ),
    );

    expect(
      tester.getSize(find.byType(ThreatClusterMarker)),
      threatClusterMarkerSizeFor(1),
    );
    expect(_inMarker(find.byType(ThreatHeadingArrow)), findsNothing);

    await tester.tap(find.byType(ThreatClusterMarker));
    await tester.pumpAndSettle();
    expect(find.textContaining('Heading'), findsNothing);
  });

  testWidgets('map marker uses a circular halo and the catalogue glyph', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        Center(
          child: ThreatClusterMarker(
            events: [
              _event(
                id: 'tornado',
                title: 'Tornado',
                type: ThreatType.stormTornado,
                icon: 'tornado',
              ),
            ],
          ),
        ),
      ),
    );

    expect(_inMarker(find.byType(ThreatMapHalo)), findsOneWidget);
    final icons = tester.widgetList<ThreatIcon>(
      _inMarker(find.byType(ThreatIcon)),
    );
    expect(icons, hasLength(1));
    expect(icons.single.iconName, 'tornado');
    expect(icons.single.size, threatMapIconSizeFor(ThreatType.stormTornado));
    expect(icons.single.color, const Color(0xFFE74C3C));
    expect(_inMarker(find.byIcon(Icons.tornado)), findsOneWidget);
    expect(_inMarker(find.byType(ThreatHeadingArrow)), findsNothing);
  });

  testWidgets('a moving hazard keeps its glyph upright and turns the arrow', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        Center(
          child: ThreatClusterMarker(
            events: [
              _event(
                id: 'west',
                title: 'Wind moving west',
                type: ThreatType.stormWind,
                movementDirection: MovementDirection.west,
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.byType(ThreatMapHalo), findsOneWidget);
    final arrow = find.byType(ThreatHeadingArrow);
    expect(arrow, findsOneWidget);
    expect(
      tester.widget<ThreatHeadingArrow>(arrow).angleRadians,
      movementDirectionRotationRadians(MovementDirection.west),
    );
    expect(
      find.descendant(of: arrow, matching: find.byType(ThreatIcon)),
      findsNothing,
    );
    expect(
      find.descendant(
        of: find.byType(ThreatMapHalo),
        matching: find.byType(ThreatIcon),
      ),
      findsOneWidget,
    );
  });

  testWidgets('storm sub-type map icons are one third smaller than the rest', (
    tester,
  ) async {
    const windKey = Key('wind-marker');
    const tornadoKey = Key('tornado-marker');
    const floodKey = Key('flood-marker');
    await tester.pumpWidget(
      _app(
        Column(
          children: [
            ThreatClusterMarker(
              key: windKey,
              events: [
                _event(
                  id: 'wind',
                  title: 'Strong wind',
                  type: ThreatType.stormWind,
                ),
              ],
            ),
            ThreatClusterMarker(
              key: tornadoKey,
              events: [
                _event(
                  id: 'tornado',
                  title: 'Tornado',
                  type: ThreatType.stormTornado,
                  icon: 'tornado',
                ),
              ],
            ),
            ThreatClusterMarker(
              key: floodKey,
              events: [
                _event(
                  id: 'flood',
                  title: 'Flood',
                  type: ThreatType.flood,
                  icon: 'flood',
                ),
              ],
            ),
          ],
        ),
      ),
    );

    double iconSize(Key key) {
      return tester
          .widget<ThreatIcon>(
            find.descendant(
              of: find.byKey(key),
              matching: find.byType(ThreatIcon),
            ),
          )
          .size;
    }

    expect(iconSize(windKey), threatClusterCompactIconSize);
    expect(iconSize(tornadoKey), threatClusterCompactIconSize);
    expect(iconSize(floodKey), threatClusterIconSize);
    expect(iconSize(windKey), closeTo(iconSize(floodKey) * 2 / 3, 0.01));
  });

  testWidgets('ThreatIcon stays a single glyph outside the map', (
    tester,
  ) async {
    await tester.pumpWidget(
      _app(
        const Center(
          child: ThreatIcon(
            iconName: 'air',
            color: Color(0xFFE74C3C),
            size: 28,
          ),
        ),
      ),
    );

    expect(find.byType(ThreatIcon), findsOneWidget);
    expect(find.byType(ThreatMapHalo), findsNothing);
    final icon = tester.widget<Icon>(find.byIcon(Icons.air));
    expect(icon.size, 28);
    expect(icon.color, const Color(0xFFE74C3C));
  });
}
