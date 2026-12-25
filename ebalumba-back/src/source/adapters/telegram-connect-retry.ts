import { Logger } from '@nestjs/common';
import { TelegramClientPort } from './telegram.types';
import {
  TELEGRAM_RETRY_WINDOW_MS,
  telegramRetryDelayMs,
} from './telegram-reconnect';

/**
 * Connects the Telegram client with exponential backoff inside the retry
 * window. `cancel` stops the retries and wakes a pending wait at once.
 */
export class TelegramConnectRetry {
  private cancelled = false;
  private sleepTimer: ReturnType<typeof setTimeout> | undefined;
  private wakeSleep: (() => void) | undefined;

  constructor(private readonly logger: Logger) {}

  reset(): void {
    this.cancelled = false;
  }

  cancel(): void {
    this.cancelled = true;
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = undefined;
    }
    const wake = this.wakeSleep;
    this.wakeSleep = undefined;
    wake?.();
  }

  async connect(client: TelegramClientPort): Promise<boolean> {
    const deadline = Date.now() + TELEGRAM_RETRY_WINDOW_MS;
    let attempt = 0;
    while (!this.cancelled && Date.now() < deadline) {
      attempt += 1;
      try {
        await client.connect();
        this.logger.log(
          JSON.stringify({
            event: 'telegram_adapter_connected',
            attempt,
          }),
        );
        return true;
      } catch (error) {
        const remaining = deadline - Date.now();
        const waitMs = Math.min(
          telegramRetryDelayMs(attempt),
          Math.max(remaining, 0),
        );
        const giveUp = this.cancelled || waitMs <= 0;
        this.logger.warn(
          JSON.stringify({
            event: giveUp
              ? 'telegram_adapter_connect_failed'
              : 'telegram_adapter_connect_retry',
            attempt,
            nextDelayMs: giveUp ? undefined : waitMs,
            retryWindowMs: TELEGRAM_RETRY_WINDOW_MS,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        if (giveUp) {
          return false;
        }
        await this.sleep(waitMs);
      }
    }
    return false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.wakeSleep = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = undefined;
        this.wakeSleep = undefined;
        resolve();
      }, ms);
    });
  }
}
