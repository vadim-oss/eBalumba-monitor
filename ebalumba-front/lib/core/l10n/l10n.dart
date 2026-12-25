import 'package:ebalumba_front/l10n/app_localizations.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

export 'package:ebalumba_front/l10n/app_localizations.dart';

/// Locale of the text produced outside the widget tree.
const appLocale = Locale('en');

/// Localized strings for code without a [BuildContext]: controllers, speech,
/// and the travel-mode background engine. Widgets use [L10nContext.l10n].
final appLocalizationsProvider = Provider<AppLocalizations>(
  (ref) => lookupAppLocalizations(appLocale),
);

extension L10nContext on BuildContext {
  AppLocalizations get l10n => AppLocalizations.of(this);
}
