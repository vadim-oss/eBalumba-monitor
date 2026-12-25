/**
 * How far a timestamp reported by an external sender (a webhook's
 * `occurredAt`, a demo message's `publishedAt`) may lie in the future, to
 * absorb clock skew between the sender and this server. A later time would
 * hold state back until the clock reaches it, so such input is rejected (400).
 */
export const MAX_FUTURE_SKEW_MS = 5 * 60_000;

/** Whether `timestamp` lies no more than {@link MAX_FUTURE_SKEW_MS} after `now`. */
export function isWithinFutureSkew(timestamp: Date, now = new Date()): boolean {
  return timestamp.getTime() <= now.getTime() + MAX_FUTURE_SKEW_MS;
}
