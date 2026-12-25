import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/map/presentation/imprecise_threat_overlay.dart';
import 'package:ebalumba_front/features/map/presentation/map_fallback.dart';
import 'package:ebalumba_front/features/threats/domain/threat_event.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('imprecise threat chips stay visible and retry stays tappable', (
    tester,
  ) async {
    var retries = 0;
    await tester.binding.setSurfaceSize(const Size(360, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: SizedBox(
            width: 360,
            height: 420,
            child: Stack(
              children: [
                MapFallback(
                  phase: MapDataPhase.failure,
                  geometry: _square(),
                  onRetry: () => retries++,
                ),
                ImpreciseThreatOverlay(events: [_event()]),
              ],
            ),
          ),
        ),
      ),
    );

    expect(find.text('Map data is temporarily unavailable'), findsOneWidget);
    expect(find.text('Strong wind · Lakeshire'), findsOneWidget);
    await tester.tap(find.text('Try again'));
    expect(retries, 1);
  });
}

ThreatEvent _event() {
  return ThreatEvent(
    id: 'event-1',
    version: 1,
    threatType: ThreatType.stormWind,
    status: ThreatStatus.active,
    title: 'Strong wind',
    icon: 'air',
    color: '#E74C3C',
    speechLabel: 'strong wind',
    regionName: 'Lakeshire',
    lastEvidenceAt: DateTime.utc(2026, 9, 29),
  );
}

GeoJsonPolygonGeometry _square() {
  return GeoJsonPolygonGeometry.tryParse(const {
    'type': 'Polygon',
    'coordinates': [
      [
        [-26.0, 46.0],
        [-25.0, 46.0],
        [-25.0, 47.0],
        [-26.0, 47.0],
        [-26.0, 46.0],
      ],
    ],
  })!;
}
