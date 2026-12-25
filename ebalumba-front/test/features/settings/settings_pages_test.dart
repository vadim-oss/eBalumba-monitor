import 'package:ebalumba_front/core/storage/saved_region.dart';
import 'package:ebalumba_front/features/settings/application/settings_models.dart';
import 'package:ebalumba_front/features/settings/application/settings_providers.dart';
import 'package:ebalumba_front/features/settings/presentation/settings_page.dart';
import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('settings overview shows region and notifications', (
    tester,
  ) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          settingsSummaryProvider.overrideWith(
            (ref) async => const SettingsSummary(
              stateName: 'Lakeshire',
              locationMode: LocationMode.manual,
            ),
          ),
        ],
        child: const MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: SettingsPage(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(find.text('Alert region'), findsOneWidget);
    expect(find.text('Notifications'), findsOneWidget);
    expect(find.textContaining('Lakeshire · Whole state'), findsOneWidget);
    expect(find.textContaining('Set manually'), findsOneWidget);
    expect(find.text('Screen, voice, sound'), findsOneWidget);
  });
}
