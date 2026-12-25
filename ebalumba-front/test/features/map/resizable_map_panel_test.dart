import 'package:ebalumba_front/features/map/domain/map_layout_limits.dart';
import 'package:ebalumba_front/features/map/presentation/resizable_map_panel.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('clamps the stored fraction to the current window', () {
    final limits = MapHeightLimits.forAvailableHeight(640);
    expect(limits.clamp(2 / 3), lessThan(limits.maxFraction + 0.001));
    expect(limits.clamp(0.01), limits.minFraction);
    expect(limits.clamp(0.99), limits.maxFraction);
    expect(limits.minFraction, lessThan(limits.maxFraction));
  });

  testWidgets('drag reports the fraction only when the gesture ends', (
    tester,
  ) async {
    final ends = <double>[];
    await _pump(tester, onHeightFractionEnd: ends.add);

    final gesture = await tester.startGesture(
      tester.getCenter(find.byKey(const Key('map-resize-handle'))),
    );
    await gesture.moveBy(const Offset(0, 40));
    await tester.pump();
    expect(ends, isEmpty);
    await gesture.moveBy(const Offset(0, 40));
    await tester.pump();
    expect(ends, isEmpty);
    await gesture.up();
    await tester.pump();

    expect(ends, hasLength(1));
    expect(ends.single, greaterThan(0.5));
  });

  testWidgets('triangle toggles collapse and keeps the map state', (
    tester,
  ) async {
    final collapsed = <bool>[];
    await _pump(tester, onCollapsedChanged: collapsed.add);

    final mapState = tester.state<_ProbeState>(find.byType(_Probe));
    await tester.tap(find.byTooltip('Collapse map'));
    await tester.pump();

    expect(collapsed, [true]);
    expect(tester.state<_ProbeState>(find.byType(_Probe)), same(mapState));
    expect(find.byType(_Probe), findsOneWidget);
  });

  testWidgets('reduced motion still collapses without waiting', (tester) async {
    final collapsed = <bool>[];
    await _pump(
      tester,
      disableAnimations: true,
      onCollapsedChanged: collapsed.add,
    );

    await tester.tap(find.byTooltip('Collapse map'));
    await tester.pump();
    expect(collapsed, [true]);
    expect(find.byType(_Probe), findsOneWidget);
  });

  testWidgets('arrow keys change the height from the handle', (tester) async {
    final ends = <double>[];
    await _pump(tester, onHeightFractionEnd: ends.add);
    await tester.pump();

    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pump();

    expect(ends, isNotEmpty);
    expect(ends.single, lessThan(0.5));
  });

  testWidgets('arrow keys work after the triangle button takes focus', (
    tester,
  ) async {
    final ends = <double>[];
    await _pump(tester, onHeightFractionEnd: ends.add);
    await tester.pump();

    await tester.tap(find.byTooltip('Collapse map'));
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.pump();

    expect(ends, isNotEmpty);
    expect(ends.last, greaterThan(0.5));
  });
}

Future<void> _pump(
  WidgetTester tester, {
  ValueChanged<double>? onHeightFractionEnd,
  ValueChanged<bool>? onCollapsedChanged,
  bool disableAnimations = false,
}) {
  return tester.pumpWidget(
    MediaQuery(
      data: MediaQueryData(disableAnimations: disableAnimations),
      child: MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: SizedBox(
            height: 640,
            child: ResizableMapPanel(
              heightFraction: 0.5,
              collapsed: false,
              onHeightFractionEnd: onHeightFractionEnd ?? (_) {},
              onCollapsedChanged: onCollapsedChanged ?? (_) {},
              map: const _Probe(),
              content: const ColoredBox(color: Color(0xFF111111)),
            ),
          ),
        ),
      ),
    ),
  );
}

class _Probe extends StatefulWidget {
  const _Probe();

  @override
  State<_Probe> createState() => _ProbeState();
}

class _ProbeState extends State<_Probe> {
  @override
  Widget build(BuildContext context) {
    return const ColoredBox(color: Color(0xFF0057B7));
  }
}
