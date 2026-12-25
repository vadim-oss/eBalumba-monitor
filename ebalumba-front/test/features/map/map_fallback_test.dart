import 'package:ebalumba_front/core/geo/geojson.dart';
import 'package:ebalumba_front/features/location/domain/admin_region.dart';
import 'package:ebalumba_front/features/map/application/map_data_state.dart';
import 'package:ebalumba_front/features/map/presentation/map_fallback.dart';
import 'package:ebalumba_front/features/map/presentation/region_map.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('loading shows the outline and an explained progress state', (
    tester,
  ) async {
    await _pump(
      tester,
      const MapFallback(phase: MapDataPhase.loading, geometry: null),
    );

    expect(find.text('Loading map…'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(find.text('Try again'), findsNothing);
    expect(_outlinePainter(), findsNothing);

    await _pump(
      tester,
      MapFallback(phase: MapDataPhase.loading, geometry: _square()),
    );
    expect(_outlinePainter(), findsOneWidget);
  });

  testWidgets('the outline is painted with the neutral theme colours', (
    tester,
  ) async {
    await _pump(
      tester,
      MapFallback(phase: MapDataPhase.ready, geometry: _square()),
    );
    final painter =
        tester.widget<CustomPaint>(_outlinePainter()).painter!
            as CountryOutlinePainter;
    final scheme = Theme.of(tester.element(_outlinePainter())).colorScheme;
    expect(painter.fill, scheme.surfaceContainerHigh);
    expect(painter.stroke, scheme.outline);
    expect(find.byType(CircularProgressIndicator), findsNothing);
  });

  testWidgets('recovering explains the update and failure offers retry', (
    tester,
  ) async {
    await _pump(
      tester,
      MapFallback(phase: MapDataPhase.recovering, geometry: _square()),
    );
    expect(find.text('Updating map…'), findsOneWidget);
    expect(find.text('Try again'), findsNothing);

    var retries = 0;
    await _pump(
      tester,
      MapFallback(
        phase: MapDataPhase.failure,
        geometry: _square(),
        onRetry: () => retries++,
      ),
    );
    expect(find.text('Map data is temporarily unavailable'), findsOneWidget);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    await tester.tap(find.text('Try again'));
    expect(retries, 1);
  });

  test('place labels stay hidden until backend geometry exists', () {
    const bare = AdminRegion(id: 'LAKESHIRE', name: 'Lakeshire', type: 'STATE');
    final outlined = AdminRegion(
      id: 'LAKESHIRE',
      name: 'Lakeshire',
      type: 'STATE',
      geometry: _square(),
    );

    expect(showPlaceLabelsForRegions(const []), isFalse);
    expect(showPlaceLabelsForRegions(const [bare]), isFalse);
    expect(showPlaceLabelsForRegions([outlined]), isTrue);
  });
}

Future<void> _pump(WidgetTester tester, Widget child) {
  return tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: SizedBox(width: 320, height: 240, child: child)),
    ),
  );
}

Finder _outlinePainter() {
  return find.byWidgetPredicate(
    (widget) =>
        widget is CustomPaint && widget.painter is CountryOutlinePainter,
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
