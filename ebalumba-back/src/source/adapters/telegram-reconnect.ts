export const TELEGRAM_RETRY_DELAY_MS = 1_000;
/** Longest wait between two connection attempts (teleproto's own cap). */
const TELEGRAM_RETRY_MAX_DELAY_MS = 64_000;
/** How long the adapter keeps trying to make its first connection. */
export const TELEGRAM_RETRY_WINDOW_MS = 2 * 60 * 60 * 1_000;

/** Wait before connection attempt `attempt + 1`: 1 s doubling up to 64 s. */
export function telegramRetryDelayMs(attempt: number): number {
  return Math.min(
    TELEGRAM_RETRY_DELAY_MS * 2 ** Math.max(attempt - 1, 0),
    TELEGRAM_RETRY_MAX_DELAY_MS,
  );
}
