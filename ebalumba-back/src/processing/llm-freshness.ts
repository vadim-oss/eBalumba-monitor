import { MessageOrigin } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import { LlmSkipReason } from './llm-skip-reason';
import type { ProcessingState } from './state/processing-state';

/**
 * Operational messages go stale: a LIVE message older than the freshness
 * window (PROCESSING_MAX_MESSAGE_AGE_MINUTES) gets no LLM call, retry or queue
 * slot: its warning would arrive too late to matter. BULK processing (demo
 * ingestion, reprocessing, CLI) is not limited.
 */
export function isTooOldForLlm(
  input: {
    origin: MessageOrigin;
    raw: Pick<RawMessage, 'publishedAt' | 'receivedAt'>;
  },
  maxAgeMs: number | undefined,
  now = Date.now(),
): boolean {
  if (input.origin !== MessageOrigin.LIVE || !maxAgeMs || maxAgeMs <= 0) {
    return false;
  }
  const at = messageTime(input.raw);
  return at !== null && now - at > maxAgeMs;
}

export function messageTime(
  rawMessage: Pick<RawMessage, 'publishedAt' | 'receivedAt'>,
): number | null {
  const value = rawMessage.publishedAt ?? rawMessage.receivedAt ?? null;
  if (!value) {
    return null;
  }
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

/** A skip worth retrying: not AI being off and not a stale message. */
export function isRetryableLlmSkip(reason: LlmSkipReason | null): boolean {
  return (
    reason !== null &&
    reason !== LlmSkipReason.AI_DISABLED &&
    reason !== LlmSkipReason.STALE
  );
}

/**
 * The message needed the LLM and no provider answered: the pipeline fails
 * so the message goes to FAILED + nextRetryAt instead of a silent
 * DETERMINISTIC / UNRESOLVED run.
 */
export class LlmUnavailableError extends Error {
  constructor(
    readonly reason: LlmSkipReason,
    readonly processingState: ProcessingState,
  ) {
    super(`llm_unavailable:${reason}`);
    this.name = 'LlmUnavailableError';
  }
}
