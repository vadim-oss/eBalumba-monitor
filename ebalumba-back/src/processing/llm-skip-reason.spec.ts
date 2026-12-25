import {
  AiBudgetExceededError,
  AiInvalidOutputError,
  AiProviderTimeoutError,
  StaleMessageError,
} from '../ai/providers/ai-provider.errors';
import { LlmSkipReason, llmSkipReasonOf } from './llm-skip-reason';

describe('llmSkipReasonOf', () => {
  it('names our own budget limit', () => {
    expect(llmSkipReasonOf(new AiBudgetExceededError())).toBe(
      LlmSkipReason.AI_BUDGET_EXCEEDED,
    );
  });

  it('names stale messages', () => {
    expect(llmSkipReasonOf(new StaleMessageError())).toBe(LlmSkipReason.STALE);
  });

  it('names timeouts', () => {
    expect(
      llmSkipReasonOf(new AiProviderTimeoutError('gemini', 'model', 30000)),
    ).toBe(LlmSkipReason.TIMEOUT);
    const abort = new Error('The operation was aborted');
    abort.name = 'AbortError';
    expect(llmSkipReasonOf(abort)).toBe(LlmSkipReason.TIMEOUT);
  });

  it('names answers that do not match the schema', () => {
    expect(
      llmSkipReasonOf(
        new AiInvalidOutputError('provider returned invalid structured output'),
      ),
    ).toBe(LlmSkipReason.INVALID_OUTPUT);
    expect(
      llmSkipReasonOf(new AiInvalidOutputError('missing_batch_result:abc')),
    ).toBe(LlmSkipReason.INVALID_OUTPUT);
  });

  it('classifies by error type, not by message text', () => {
    expect(llmSkipReasonOf(new Error('ai_budget_exceeded'))).toBe(
      LlmSkipReason.PROVIDER_ERROR,
    );
    expect(llmSkipReasonOf(new Error('request timed out after 30000ms'))).toBe(
      LlmSkipReason.PROVIDER_ERROR,
    );
  });

  it('treats anything else as a provider error', () => {
    expect(llmSkipReasonOf(new Error('503 Service Unavailable'))).toBe(
      LlmSkipReason.PROVIDER_ERROR,
    );
    expect(llmSkipReasonOf('boom')).toBe(LlmSkipReason.PROVIDER_ERROR);
  });
});
