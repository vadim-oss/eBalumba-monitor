import 'package:ebalumba_front/core/bootstrap/app_bootstrap_page.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/presentation/home_page.dart';
import 'package:ebalumba_front/features/onboarding/presentation/onboarding_page.dart';
import 'package:ebalumba_front/features/settings/presentation/notification_settings_page.dart';
import 'package:ebalumba_front/features/settings/presentation/region_settings_page.dart';
import 'package:ebalumba_front/features/settings/presentation/settings_page.dart';
import 'package:flutter/material.dart';

class EbalumbaApp extends StatelessWidget {
  const EbalumbaApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      onGenerateTitle: (context) => context.l10n.appTitle,
      locale: appLocale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF1B4F72),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
      ),
      // The bootstrap page is the root route; it replaces itself with
      // onboarding or home, so whichever page the user lands on is the only
      // route on the stack and shows no back button.
      routes: {
        AppBootstrapPage.route: (_) => const AppBootstrapPage(),
        OnboardingPage.route: (_) => const OnboardingPage(),
        HomePage.route: (_) => const HomePage(),
        SettingsPage.route: (_) => const SettingsPage(),
        RegionSettingsPage.route: (_) => const RegionSettingsPage(),
        NotificationSettingsPage.route: (_) => const NotificationSettingsPage(),
      },
    );
  }
}
