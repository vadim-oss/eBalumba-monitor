import type { AiInvocationResult } from '../invocation/ai-invocation.service';
import type { AiBudgetRequest } from '../budget/ai-budget.service';
import type { LlmCallUsage } from '../invocation/llm-call-usage';
import type { ProcessingState } from '../../processing/state/processing-state';

/** Origin and freshness of the message for the LLM call budget. */
export function llmBudgetOf(
  state: ProcessingState,
): Omit<AiBudgetRequest, 'sourceId'> {
  return {
    origin: state.message.origin,
    publishedAt: state.message.raw.publishedAt ?? null,
    official: state.message.sourceIsOfficial,
  };
}

/** Remembers which provider and model actually answered for the run. */
export function recordLlmAnswer(
  state: ProcessingState,
  result: Pick<AiInvocationResult<unknown>, 'provider' | 'model'>,
): void {
  if (result.provider) {
    state.llm.provider = result.provider;
    state.llm.model = result.model ?? null;
  }
}

/** Adds what one LLM request cost to the run totals. */
export function recordLlmUsage(
  state: ProcessingState,
  usage: LlmCallUsage,
): void {
  const llm = state.llm;
  llm.calls += usage.calls;
  llm.cacheHits += usage.cacheHits;
  llm.fallbackUses += usage.fallbackUses;
  llm.budgetWaits += usage.budgetWaits;
  llm.budgetWaitMs += usage.budgetWaitMs;
  if (usage.batchSize != null) {
    llm.batchSize = Math.max(llm.batchSize ?? 0, usage.batchSize);
  }
}
