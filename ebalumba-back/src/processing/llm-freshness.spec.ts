import { MessageOrigin } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import { isRetryableLlmSkip, isTooOldForLlm } from './llm-freshness';
import { LlmSkipReason } from './llm-skip-reason';

const NOW = Date.UTC(2026, 9, 5, 12, 0, 0);
const WINDOW = 30 * 60_000;

function message(
  minutesAgo: number,
): Pick<RawMessage, 'publishedAt' | 'receivedAt'> {
  return {
    publishedAt: new Date(NOW - minutesAgo * 60_000),
    receivedAt: new Date(NOW),
  };
}

describe('isTooOldForLlm', () => {
  it('stops the LLM for a LIVE message older than the window', () => {
    expect(
      isTooOldForLlm(
        { origin: MessageOrigin.LIVE, raw: message(31) },
        WINDOW,
        NOW,
      ),
    ).toBe(true);
    expect(
      isTooOldForLlm(
        { origin: MessageOrigin.LIVE, raw: message(29) },
        WINDOW,
        NOW,
      ),
    ).toBe(false);
  });

  it('never limits BULK messages or a missing window', () => {
    expect(
      isTooOldForLlm(
        { origin: MessageOrigin.BULK, raw: message(600) },
        WINDOW,
        NOW,
      ),
    ).toBe(false);
    expect(
      isTooOldForLlm(
        { origin: MessageOrigin.LIVE, raw: message(600) },
        undefined,
        NOW,
      ),
    ).toBe(false);
  });
});

describe('isRetryableLlmSkip', () => {
  it('retries provider problems but not a disabled AI or a stale message', () => {
    expect(isRetryableLlmSkip(LlmSkipReason.AI_BUDGET_EXCEEDED)).toBe(true);
    expect(isRetryableLlmSkip(LlmSkipReason.TIMEOUT)).toBe(true);
    expect(isRetryableLlmSkip(LlmSkipReason.AI_DISABLED)).toBe(false);
    expect(isRetryableLlmSkip(LlmSkipReason.STALE)).toBe(false);
    expect(isRetryableLlmSkip(null)).toBe(false);
  });
});
