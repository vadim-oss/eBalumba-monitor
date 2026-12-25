import {
  languageDictionary,
  phraseAlternationSource,
  type LanguageDictionary,
} from '../dictionaries/language-dictionary';

/**
 * The display window an informational message states for itself, in minutes
 * from its publication (`earliestMinutes` is always 0: an advisory applies
 * from the moment it is issued).
 */
export interface InfoWindow {
  earliestMinutes: number;
  latestMinutes: number;
}

interface WindowPatterns {
  duration: RegExp;
  clock: RegExp;
  periods: Array<{ pattern: RegExp; until: string; dayOffset: number }>;
  unitMinutes: Map<string, { minutes: number; singular: boolean }>;
  maxMinutes: number;
}

const patternCache = new WeakMap<LanguageDictionary, WindowPatterns>();

const MINUTES_PER_DAY = 1_440;

function windowPatterns(): WindowPatterns {
  const dictionary = languageDictionary();
  const cached = patternCache.get(dictionary);
  if (cached) {
    return cached;
  }
  const windows = dictionary.infoWindows;
  const unitMinutes = new Map<string, { minutes: number; singular: boolean }>();
  for (const unit of windows.durationUnits) {
    for (const word of unit.singular) {
      unitMinutes.set(word, { minutes: unit.minutes, singular: true });
    }
    for (const word of unit.plural) {
      unitMinutes.set(word, { minutes: unit.minutes, singular: false });
    }
  }
  const patterns: WindowPatterns = {
    duration: new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${phraseAlternationSource(windows.durationPrefixes)})\\s+(?:(\\d{1,4})\\s*)?(${phraseAlternationSource([...unitMinutes.keys()])})(?![\\p{L}\\p{N}])`,
      'gu',
    ),
    clock: new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${phraseAlternationSource(windows.untilWords)})\\s+(\\d{1,2}):(\\d{2})(?![\\p{L}\\p{N}:])`,
      'gu',
    ),
    periods: windows.namedPeriods.map((period) => ({
      pattern: new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${phraseAlternationSource([period.phrase])})(?![\\p{L}\\p{N}])`,
        'gu',
      ),
      until: period.until,
      dayOffset: period.dayOffset,
    })),
    unitMinutes,
    maxMinutes: windows.maxMinutes,
  };
  patternCache.set(dictionary, patterns);
  return patterns;
}

/**
 * Reads the time window of an informational message from normalized text,
 * driven by `infoWindows` in `dictionaries.json`. Three phrase shapes are
 * understood, nothing else:
 *
 * - a duration: `for the next 6 hours`, `over the next 30 minutes`,
 *   `for the next hour` (a singular unit without a number means one);
 * - a clock time: `until 18:00` (24-hour, the next such time after
 *   publication);
 * - a named period: `through tonight` (until the next 06:00), `through this
 *   evening` (until the next midnight), `through tomorrow morning` (until
 *   12:00 on the next calendar day).
 *
 * Clock times are UTC, the time zone every timestamp in the system uses.
 * The window always starts at publication. When the text states no window,
 * states windows that disagree, or one longer than `maxMinutes`, the result
 * is null: an unparsed window is left to the LLM rather than guessed.
 */
export function parseInfoWindow(
  normalizedText: string,
  publishedAt: Date | null | undefined,
): InfoWindow | null {
  const patterns = windowPatterns();
  const found = new Set<number>();
  for (const minutes of durationMinutes(normalizedText, patterns)) {
    found.add(minutes);
  }
  if (publishedAt && !Number.isNaN(publishedAt.getTime())) {
    for (const minutes of clockMinutes(normalizedText, publishedAt, patterns)) {
      found.add(minutes);
    }
    for (const minutes of periodMinutes(
      normalizedText,
      publishedAt,
      patterns,
    )) {
      found.add(minutes);
    }
  }
  if (found.size !== 1) {
    return null;
  }
  const [latestMinutes] = [...found];
  if (latestMinutes <= 0 || latestMinutes > patterns.maxMinutes) {
    return null;
  }
  return { earliestMinutes: 0, latestMinutes };
}

function durationMinutes(text: string, patterns: WindowPatterns): number[] {
  const values: number[] = [];
  for (const match of text.matchAll(patterns.duration)) {
    const unit = patterns.unitMinutes.get(match[2]);
    if (!unit) {
      continue;
    }
    if (match[1] === undefined) {
      if (unit.singular) {
        values.push(unit.minutes);
      }
      continue;
    }
    values.push(Number(match[1]) * unit.minutes);
  }
  return values;
}

function clockMinutes(
  text: string,
  publishedAt: Date,
  patterns: WindowPatterns,
): number[] {
  const values: number[] = [];
  for (const match of text.matchAll(patterns.clock)) {
    const minutes = minutesUntilNextClock(
      publishedAt,
      Number(match[1]),
      Number(match[2]),
    );
    if (minutes != null) {
      values.push(minutes);
    }
  }
  return values;
}

function periodMinutes(
  text: string,
  publishedAt: Date,
  patterns: WindowPatterns,
): number[] {
  const values: number[] = [];
  for (const period of patterns.periods) {
    period.pattern.lastIndex = 0;
    if (!period.pattern.test(text)) {
      continue;
    }
    const [hours, minutes] = period.until.split(':').map(Number);
    const value =
      period.dayOffset > 0
        ? minutesUntilClockOnDay(publishedAt, hours, minutes, period.dayOffset)
        : minutesUntilNextClock(publishedAt, hours, minutes);
    if (value != null) {
      values.push(value);
    }
  }
  return values;
}

/** Minutes from `from` to the next HH:MM (UTC) strictly after it. */
function minutesUntilNextClock(
  from: Date,
  hours: number,
  minutes: number,
): number | null {
  if (!isClock(hours, minutes)) {
    return null;
  }
  const sameDay = minutesUntilClockOnDay(from, hours, minutes, 0);
  if (sameDay == null) {
    return null;
  }
  return sameDay > 0 ? sameDay : sameDay + MINUTES_PER_DAY;
}

/** Minutes from `from` to HH:MM (UTC) on the calendar day `dayOffset` days later. */
function minutesUntilClockOnDay(
  from: Date,
  hours: number,
  minutes: number,
  dayOffset: number,
): number | null {
  if (!isClock(hours, minutes)) {
    return null;
  }
  const target = Date.UTC(
    from.getUTCFullYear(),
    from.getUTCMonth(),
    from.getUTCDate() + dayOffset,
    hours,
    minutes,
  );
  return Math.ceil((target - from.getTime()) / 60_000);
}

function isClock(hours: number, minutes: number): boolean {
  return (
    Number.isInteger(hours) &&
    Number.isInteger(minutes) &&
    hours >= 0 &&
    hours <= 23 &&
    minutes >= 0 &&
    minutes <= 59
  );
}
