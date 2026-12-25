import { randomUUID } from 'crypto';
import type { AIMessage, BaseMessage } from '@langchain/core/messages';
import type { LlmCallLogInput } from '../logging/llm-call.logger';
import {
  AMBIGUITY_RESOLUTION_PROMPT_ID,
  AMBIGUITY_RESOLUTION_PROMPT_VERSION,
  ambiguityResolutionPrompt,
} from '../prompts/ambiguity-resolution.prompt';
import {
  extractFinishReason,
  extractUsage,
} from '../providers/langchain-response';
import type { ProviderSpec } from '../providers/provider-spec';

/** What one agent run shares across its model calls in the call log. */
export interface AgentCallLogContext {
  spec: ProviderSpec;
  rawMessageId: string;
  system: BaseMessage;
  human: BaseMessage;
  answerTool: string;
  maxSteps: number;
  timeoutMs: number;
}

/**
 * One `llm_call_summary` / `llm_request_response` entry per agent model call,
 * in the same shape as structured calls: the prompt is the agent's system and
 * first human message, `parsed` is the tool calls the model asked for, and
 * the cache is always `disabled` (agent calls are never cached).
 */
export function agentCallLogInput(
  context: AgentCallLogContext,
  call: {
    step: number;
    durationMs: number;
    response?: AIMessage;
    error?: unknown;
  },
): LlmCallLogInput {
  return {
    llmCallId: randomUUID(),
    provider: context.spec.kind,
    model: context.spec.model,
    promptId: AMBIGUITY_RESOLUTION_PROMPT_ID,
    promptVersion: AMBIGUITY_RESOLUTION_PROMPT_VERSION,
    messages: [
      { role: 'system', content: context.system.text },
      { role: 'human', content: context.human.text },
    ],
    responseSchema: context.answerTool,
    generationParameters: {
      agentStep: call.step,
      maxSteps: context.maxSteps,
      schemaVersion: ambiguityResolutionPrompt.schemaVersion,
    },
    timeoutMs: context.timeoutMs,
    durationMs: call.durationMs,
    cacheKey: '',
    cacheHit: false,
    cacheStatus: 'disabled',
    success: call.error === undefined,
    requestIds: [context.rawMessageId],
    ...(call.response
      ? {
          parsed: call.response.tool_calls ?? [],
          rawMessage: call.response,
          usage: extractUsage(call.response),
          finishReason: extractFinishReason(call.response),
        }
      : { error: call.error }),
  };
}
