import 'package:ebalumba_front/app/providers.dart';
import 'package:ebalumba_front/core/errors/app_error_handler.dart';
import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:ebalumba_front/features/map/presentation/home_page.dart';
import 'package:ebalumba_front/features/onboarding/presentation/onboarding_page.dart';
import 'package:ebalumba_front/features/settings/application/saved_region_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Root route. Reads the stored installation and region and replaces itself
/// with home (both present) or onboarding. When the stored settings cannot
/// be read it shows the error with a retry instead of guessing a route, so a
/// configured installation is never sent through onboarding again.
class AppBootstrapPage extends ConsumerStatefulWidget {
  const AppBootstrapPage({super.key});

  static const route = Navigator.defaultRouteName;

  @override
  ConsumerState<AppBootstrapPage> createState() => _AppBootstrapPageState();
}

class _AppBootstrapPageState extends ConsumerState<AppBootstrapPage> {
  var _failed = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _redirect());
  }

  Future<void> _redirect() async {
    if (_failed) {
      setState(() => _failed = false);
    }
    try {
      final store = ref.read(settingsStoreProvider);
      final installationId = await store.readInstallationId();
      ref.invalidate(savedRegionProvider);
      final region = await ref.read(savedRegionProvider.future);
      if (!mounted) {
        return;
      }
      final hasTerritory = region.stateId != null;
      final route = installationId != null && hasTerritory
          ? HomePage.route
          : OnboardingPage.route;
      await Navigator.of(context).pushReplacementNamed(route);
    } catch (error, stack) {
      logAppError('bootstrap', error, stack);
      if (!mounted) {
        return;
      }
      setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: _failed
            ? Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      context.l10n.bootstrapFailed,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 12),
                    FilledButton(
                      key: const Key('bootstrap-retry'),
                      onPressed: _redirect,
                      child: Text(context.l10n.commonRetry),
                    ),
                  ],
                ),
              )
            : const CircularProgressIndicator(),
      ),
    );
  }
}
