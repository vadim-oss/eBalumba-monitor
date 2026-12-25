import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/presentation/imprecise_threat_overlay.dart';
import 'package:ebalumba_front/features/map/presentation/threat_cluster.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';

ThreatEvent _event({
  required String id,
  required String title,
  required String regionName,
  String? communityId,
  ThreatScope scopeType = ThreatScope.unknown,
}) {
  return ThreatEvent(
    id: id,
    version: 1,
    threatType: ThreatType.stormWind,
    status: ThreatStatus.active,
    title: title,
    icon: 'air',
    color: '#E74C3C',
    speechLabel: title,
    regionName: regionName,
    lastEvidenceAt: DateTime.utc(2026, 9, 6),
    scopeType: scopeType,
    communityId: communityId,
  );
}

void main() {
  test('chip label includes threat title and state name', () {
    expect(
      impreciseThreatChipLabel(
        _event(id: '1', title: 'High winds', regionName: 'Lakeshire'),
      ),
      'High winds · Lakeshire',
    );
  });

  test('state-level events do not get map markers', () {
    final markers = threatClustersFor(
      [
        _event(id: 'state', title: 'High winds', regionName: 'Lakeshire'),
        _event(
          id: 'community',
          title: 'Flash flood',
          regionName: 'Lakeshire Harbour',
          communityId: 'c1',
        ),
      ],
      [
        const AdminRegion(
          id: 'c1',
          name: 'Lakeshire Harbour',
          type: 'community',
          center: LatLng(44.3, -24.35),
        ),
        const AdminRegion(
          id: 'state-1',
          name: 'Lakeshire',
          type: 'STATE',
          center: LatLng(44.8, -24.6),
        ),
      ],
    );

    expect(markers, hasLength(1));
    expect(markers.single.events.single.title, 'Flash flood');
  });

  testWidgets('state-level chips sit over the map and do not block taps', (
    tester,
  ) async {
    var mapTaps = 0;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: Stack(
            children: [
              Positioned.fill(
                child: GestureDetector(
                  onTap: () => mapTaps += 1,
                  child: const ColoredBox(color: Color(0xFF0B1C2C)),
                ),
              ),
              ImpreciseThreatOverlay(
                events: [
                  _event(id: '1', title: 'High winds', regionName: 'Lakeshire'),
                  _event(
                    id: '2',
                    title: 'Flash flood',
                    regionName: 'Lakeshire',
                  ),
                  _event(
                    id: '3',
                    title: 'Lakeshire Harbour',
                    regionName: 'Lakeshire Harbour',
                    communityId: 'c1',
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.text('High winds · Lakeshire'), findsOneWidget);
    expect(find.text('Flash flood · Lakeshire'), findsOneWidget);
    expect(find.textContaining('Lakeshire Harbour'), findsNothing);
    expect(
      find.descendant(
        of: find.byType(ImpreciseThreatOverlay),
        matching: find.byWidgetPredicate(
          (widget) => widget is IgnorePointer && widget.ignoring,
        ),
      ),
      findsOneWidget,
    );

    await tester.tap(find.text('High winds · Lakeshire'), warnIfMissed: false);
    expect(mapTaps, 1);
  });

  test('COUNTRY events do not get a map-center marker', () {
    final markers = threatClustersFor(
      [
        _event(
          id: 'country',
          title: 'Flash flood',
          regionName: 'Arcadia',
          scopeType: ThreatScope.country,
        ),
        _event(
          id: 'community',
          title: 'High winds',
          regionName: 'Lakeshire Harbour',
          communityId: 'c1',
        ),
      ],
      [
        const AdminRegion(
          id: 'c1',
          name: 'Lakeshire Harbour',
          type: 'community',
          center: LatLng(44.3, -24.35),
        ),
        const AdminRegion(
          id: 'country-arcadia',
          name: 'Arcadia',
          type: 'COUNTRY',
          center: LatLng(44.0, -25.0),
        ),
      ],
    );

    expect(markers, hasLength(1));
    expect(markers.single.events.single.id, 'community');
  });

  testWidgets('COUNTRY events are not drawn as imprecise overlay chips', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: ImpreciseThreatOverlay(
            events: [
              _event(
                id: 'country',
                title: 'Flash flood',
                regionName: 'Arcadia',
                scopeType: ThreatScope.country,
              ),
              _event(id: 'state', title: 'High winds', regionName: 'Lakeshire'),
            ],
          ),
        ),
      ),
    );

    expect(find.text('Flash flood · Arcadia'), findsNothing);
    expect(find.text('High winds · Lakeshire'), findsOneWidget);
  });
}
