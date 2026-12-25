import 'package:ebalumba_front/core/l10n/l10n.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:intl/intl.dart';

/// Time of an event or a travel-mode fix for lists and notifications, in
/// local time and the app locale: the clock time (`HH:mm:ss`, or `HH:mm`
/// without [seconds]) for today, with the day (`dd.MM`) in front for other
/// days, so a time from before midnight is not mistaken for today's.
String formatEventTime(DateTime at, {DateTime? now, bool seconds = true}) {
  final locale = _dateLocale();
  final local = at.toLocal();
  final today = (now ?? DateTime.now()).toLocal();
  final time = DateFormat(seconds ? 'HH:mm:ss' : 'HH:mm', locale).format(local);
  final sameDay =
      local.year == today.year &&
      local.month == today.month &&
      local.day == today.day;
  if (sameDay) {
    return time;
  }
  return '${DateFormat('dd.MM', locale).format(local)} $time';
}

String? _initializedLocale;

/// Loads the date symbols of the app locale. Awaited at startup by the app
/// and by the travel engine, which has no widget tree to load them.
Future<void> initializeEventTimeFormatting() async {
  final locale = appLocale.toLanguageTag();
  await initializeDateFormatting(locale);
  _initializedLocale = locale;
}

/// The app locale once [initializeEventTimeFormatting] loaded its symbols;
/// before that null, which formats with Intl's built-in default locale.
String? _dateLocale() => _initializedLocale;
