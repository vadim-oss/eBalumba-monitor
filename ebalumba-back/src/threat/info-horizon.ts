import { InfoHorizon } from '../common/enums';

export const INFO_SHORT_LIVED_TTL_MINUTES = 60;
export const INFO_LONG_LIVED_TTL_MINUTES = 1_440;

export function infoHorizonTtlMinutes(horizon: InfoHorizon): number {
  return horizon === InfoHorizon.LONG_LIVED
    ? INFO_LONG_LIVED_TTL_MINUTES
    : INFO_SHORT_LIVED_TTL_MINUTES;
}

export function infoExpiresAt(publishedAt: Date, horizon: InfoHorizon): Date {
  return new Date(
    publishedAt.getTime() + infoHorizonTtlMinutes(horizon) * 60_000,
  );
}
