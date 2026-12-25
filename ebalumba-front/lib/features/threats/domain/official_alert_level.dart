/// Official alert severity (`alertLevel`), normalized by the backend to
/// `RED` / `YELLOW`. Red = the hazard affects the region itself, Yellow =
/// a neighbouring or approaching hazard.
const officialAlertLevelRed = 'RED';
const officialAlertLevelYellow = 'YELLOW';

/// Single fill colour used for every Yellow-level alert, regardless of type.
const officialAlertYellowHex = '#F4D03F';

/// Level of an alert that carries none: Red.
const defaultOfficialAlertLevel = officialAlertLevelRed;

/// Returns `null` when the payload carries no level at all, so callers can
/// fall back to the per-alert levels. An unrecognized value degrades to Red
/// (same safe fallback as the backend).
String? normalizeOfficialAlertLevel(Object? raw) {
  if (raw == null) {
    return null;
  }
  final normalized = raw.toString().trim().toUpperCase();
  if (normalized.isEmpty) {
    return null;
  }
  if (normalized == officialAlertLevelRed ||
      normalized == officialAlertLevelYellow) {
    return normalized;
  }
  return defaultOfficialAlertLevel;
}

/// RED when at least one alert is Red, YELLOW when alerts exist but are all
/// Yellow, `null` when there are no alerts.
String? aggregateOfficialAlertLevel(Iterable<String> levels) {
  var any = false;
  for (final level in levels) {
    any = true;
    if (level.toUpperCase() != officialAlertLevelYellow) {
      return officialAlertLevelRed;
    }
  }
  return any ? officialAlertLevelYellow : null;
}

/// Lower value = more important. Red always outranks Yellow.
int officialAlertLevelRank(String? level) {
  return level?.toUpperCase() == officialAlertLevelYellow ? 1 : 0;
}

/// Map fill colour for an alert.
///
/// Yellow alerts use one shared yellow; Red alerts use the per-type colour of
/// the backend catalog (for example red for STORM, brown for OUTAGE).
String officialAlertFillColorHex({
  required String? alertLevel,
  required String typeColorHex,
}) {
  return alertLevel?.toUpperCase() == officialAlertLevelYellow
      ? officialAlertYellowHex
      : typeColorHex;
}
