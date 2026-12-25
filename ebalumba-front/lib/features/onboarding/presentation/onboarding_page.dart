import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/presentation/home_page.dart';
import 'package:ebalumba_front/features/settings/presentation/region_settings_page.dart';
import 'package:flutter/material.dart';

class OnboardingPage extends StatelessWidget {
  const OnboardingPage({super.key});

  static const route = '/onboarding';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.l10n.appTitle)),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
            child: Text(context.l10n.onboardingDisclaimer),
          ),
          Expanded(
            child: RegionSettingsPage(
              confirmLabel: context.l10n.commonContinue,
              showScaffold: false,
              onCompleted: () {
                Navigator.of(
                  context,
                ).pushNamedAndRemoveUntil(HomePage.route, (_) => false);
              },
            ),
          ),
        ],
      ),
    );
  }
}
