export interface AbsoluteForecastRange {
  forecastFrom: Date | null;
  forecastTo: Date | null;
}

export function absoluteForecastFromMinutes(
  publishedAt: Date | string | null | undefined,
  earliestMinutes: number | null | undefined,
  latestMinutes: number | null | undefined,
): AbsoluteForecastRange {
  const origin = toDate(publishedAt);
  if (!origin) {
    return { forecastFrom: null, forecastTo: null };
  }
  const earliest = toNonNegativeInt(earliestMinutes);
  const latest = toNonNegativeInt(latestMinutes);
  if (earliest == null && latest == null) {
    return { forecastFrom: null, forecastTo: null };
  }
  if (earliest != null && latest != null && earliest > latest) {
    return { forecastFrom: null, forecastTo: null };
  }
  return {
    forecastFrom: earliest == null ? null : addMinutes(origin, earliest),
    forecastTo: latest == null ? null : addMinutes(origin, latest),
  };
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toNonNegativeInt(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function addMinutes(origin: Date, minutes: number): Date {
  return new Date(origin.getTime() + minutes * 60_000);
}
