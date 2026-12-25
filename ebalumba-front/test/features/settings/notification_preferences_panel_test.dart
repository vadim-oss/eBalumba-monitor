import 'package:ebalumba_front/features/settings/data/preferences_repository.dart';
import 'package:ebalumba_front/features/settings/presentation/notification_preferences_panel.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type.dart';
import 'package:ebalumba_front/features/threats/domain/threat_type_config.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _catalog = [
  ThreatTypeConfig(
    id: 'STORM_WIND',
    displayName: 'High winds',
    icon: 'air',
    speechLabel: 'high winds',
  ),
  ThreatTypeConfig(
    id: 'FLOOD',
    displayName: 'Flood',
    icon: 'flood',
    speechLabel: 'flood',
  ),
];

const _initial = NotificationPreferences(
  officialAlertLevels: [
    OfficialAlertLevelPreference(
      alertLevel: 'RED',
      soundEnabled: true,
      textToSpeech: true,
    ),
    OfficialAlertLevelPreference(
      alertLevel: 'YELLOW',
      soundEnabled: false,
      textToSpeech: false,
    ),
  ],
  threatTypes: [
    ThreatPreference(
      threatType: ThreatType.stormWind,
      displayEnabled: true,
      soundEnabled: true,
      textToSpeech: true,
    ),
    ThreatPreference(
      threatType: ThreatType.flood,
      displayEnabled: true,
      soundEnabled: true,
      textToSpeech: false,
    ),
  ],
  signalKinds: [
    SignalKindPreference(
      signalKind: SignalKind.info,
      displayEnabled: true,
      textToSpeech: false,
    ),
  ],
);

/// The panel inside a holder that applies every change, as the editor does.
/// Returns the list the changes are recorded in.
Future<List<NotificationPreferences>> _pumpPanel(WidgetTester tester) async {
  final changes = <NotificationPreferences>[];
  var current = _initial;
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(
        body: SingleChildScrollView(
          child: StatefulBuilder(
            builder: (context, setState) => NotificationPreferencesPanel(
              catalog: _catalog,
              preferences: current,
              onChanged: (next) {
                changes.add(next);
                setState(() => current = next);
              },
            ),
          ),
        ),
      ),
    ),
  );
  return changes;
}

/// The [index]-th chip labelled [label], in layout order.
Finder _chip(String label, int index) =>
    find.widgetWithText(FilterChip, label).at(index);

Future<void> _tap(WidgetTester tester, Finder finder) async {
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await tester.pump();
}

void main() {
  testWidgets('shows official alerts first and information last', (
    tester,
  ) async {
    await _pumpPanel(tester);

    final official = tester.getTopLeft(find.text('Official alerts'));
    final red = tester.getTopLeft(find.text('Red level'));
    final yellow = tester.getTopLeft(find.text('Yellow level'));
    final wind = tester.getTopLeft(find.text('High winds'));
    final flood = tester.getTopLeft(find.text('Flood'));
    final info = tester.getTopLeft(find.text('Information'));

    expect(official.dy, lessThan(red.dy));
    expect(red.dy, lessThan(yellow.dy));
    expect(yellow.dy, lessThan(wind.dy));
    expect(wind.dy, lessThan(flood.dy));
    expect(flood.dy, lessThan(info.dy));
  });

  testWidgets('a hazard chip changes only that hazard, in place', (
    tester,
  ) async {
    final changes = await _pumpPanel(tester);

    // Screen chips, in order: High winds, Flood, Information.
    await _tap(tester, _chip('screen', 0));

    expect(changes, hasLength(1));
    final next = changes.single;
    expect(next.threatFor(ThreatType.stormWind).displayEnabled, isFalse);
    expect(next.threatFor(ThreatType.flood), _initial.threatTypes[1]);
    expect(next.threatTypes.map((item) => item.threatType), [
      ThreatType.stormWind,
      ThreatType.flood,
    ]);
    expect(next.officialAlertLevels, _initial.officialAlertLevels);
    expect(next.signalKinds, _initial.signalKinds);
  });

  testWidgets('switching a chip off and on again restores an equal draft', (
    tester,
  ) async {
    final changes = await _pumpPanel(tester);

    await _tap(tester, _chip('screen', 0));
    await _tap(tester, _chip('screen', 0));
    // Voice chips, in order: Red, Yellow, High winds, Flood, Information.
    await _tap(tester, _chip('voice', 2));
    await _tap(tester, _chip('voice', 2));

    expect(changes, hasLength(4));
    expect(changes[2], isNot(_initial));
    expect(changes.last, _initial);
  });

  testWidgets('official and information chips update their own entries', (
    tester,
  ) async {
    final changes = await _pumpPanel(tester);

    // Sound chips, in order: Red, Yellow, High winds, Flood.
    await _tap(tester, _chip('sound', 1));
    await _tap(tester, _chip('voice', 4));

    final last = changes.last;
    expect(last.officialFor('YELLOW').soundEnabled, isTrue);
    expect(last.officialFor('RED'), _initial.officialAlertLevels.first);
    expect(last.officialAlertLevels.map((item) => item.alertLevel), [
      'RED',
      'YELLOW',
    ]);
    expect(last.signalFor(SignalKind.info).textToSpeech, isTrue);
    expect(last.threatTypes, _initial.threatTypes);
  });
}
