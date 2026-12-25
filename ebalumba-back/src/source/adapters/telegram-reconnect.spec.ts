import { telegramRetryDelayMs } from './telegram-reconnect';

describe('telegram reconnect backoff', () => {
  it('starts adapter retries at 1s and caps at 64s', () => {
    expect(telegramRetryDelayMs(1)).toBe(1_000);
    expect(telegramRetryDelayMs(2)).toBe(2_000);
    expect(telegramRetryDelayMs(7)).toBe(64_000);
    expect(telegramRetryDelayMs(8)).toBe(64_000);
  });
});
