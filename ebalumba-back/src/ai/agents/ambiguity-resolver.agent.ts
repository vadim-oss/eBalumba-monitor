import { Injectable, Logger } from '@nestjs/common';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  BaseMessage,
  isAIMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { GraphRecursionError } from '@langchain/langgraph';
import { createAgent, createMiddleware, toolStrategy } from 'langchain';
import { AppConfig } from '../../common/config/app-config.service';
import { stableSerialize } from '../../common/logging/stable-serialize';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type { ProcessingState } from '../../processing/state/processing-state';
import { AiBudgetService } from '../budget/ai-budget.service';
import {
  AMBIGUITY_RESOLUTION_PROMPT_ID,
  AMBIGUITY_RESOLUTION_PROMPT_VERSION,
  ambiguityResolutionPrompt,
} from '../prompts/ambiguity-resolution.prompt';
import { ChatModelFactory } from '../providers/chat-model.factory';
import { AiProviderTimeoutError } from '../providers/ai-provider.errors';
import { knownErrorOf, withCallTimeout } from './ambiguity-agent.call-timeout';
import { extractThinkingSummary } from '../providers/langchain-response';
import {
  providerSpecFromConfig,
  type ProviderSpec,
} from '../providers/provider-spec';
import { AmbiguityAgentDecisionSchema } from '../schemas/ambiguity-resolution.schema';

import { AmbiguityAgentToolbox } from '../tools/ambiguity-agent.toolbox';
import {
  TRACE_STAGES,
  traceRunConfig,
  tracedMessageOf,
} from '../tracing/understanding-trace';
import type { AgentToolSource } from '../tools/ambiguity-agent.toolbox';
import { LlmCallLogger } from '../logging/llm-call.logger';
import {
  agentCallLogInput,
  type AgentCallLogContext,
} from './ambiguity-agent.call-log';
import {
  llmBudgetOf,
  recordLlmAnswer,
  recordLlmUsage,
} from './llm-call-context';
import { LlmCallUsage } from '../invocation/llm-call-usage';
import { ambiguityInputOf } from './ambiguity-resolver.input';

export type AmbiguityAgentDecision =
  | {
      status: 'selected';
      regionId: string;
      thinkingSummary: string | null;
      evidence: string | null;
    }
  | {
      status: 'unresolved';
      reason: string;
      thinkingSummary: string | null;
      evidence: string | null;
    };

/** Name of the structured-answer tool the agent finishes with. */
export const AMBIGUITY_ANSWER_TOOL = 'ambiguity_resolution';

/**
 * Graph steps per agent step: a model call, then the tool node that runs the
 * tools it asked for. The final structured answer is parsed inside the model
 * node, so `AI_AGENT_MAX_STEPS` model calls fit in `2 * AI_AGENT_MAX_STEPS` steps.
 */
export function agentRecursionLimit(maxSteps: number): number {
  return 2 * maxSteps;
}

/**
 * Tool-calling ReAct agent for a genuine top-tier tie between places with the
 * same name (`langchain` `createAgent`, the LangGraph ReAct agent). The model
 * may look things up with six read-only tools and must finish with one
 * structured answer in the `AmbiguityAgentResponse` schema. Guarantees:
 *
 * - the chat model comes from the same `ChatModelFactory` and `AI_PROVIDER` /
 *   `AI_MODEL` config as every other call, and each model call takes a slot
 *   of the shared LLM budget (the message's source and origin) first;
 * - `AI_AGENT_MAX_STEPS` bounds the model calls; a run over the limit ends
 *   `unresolved` (`step_limit_exceeded`) instead of failing the message;
 * - each model call has its own `AI_TIMEOUT_MS`; a call over it aborts the
 *   run (in-flight request and any budget wait) with `AiProviderTimeoutError`;
 * - the answer passes the allowlist guard: a regionId outside the candidate
 *   group is rejected, whatever the tools returned;
 * - every model call is written to the per-call LLM log
 *   (`llm_call_summary`) like structured calls.
 *
 * Two things the structured calls have are deliberately left out. No AI
 * cache: the answer depends on tool results (active events, recent source
 * messages) that change over time, so a cached answer could be stale. No
 * provider fallback: the fallback in `AiInvocationService` re-sends one
 * structured request, while an agent run is a multi-step conversation whose
 * tool calls are provider-specific; a failed run leaves the tie unresolved
 * and the message keeps its other claims.
 */
@Injectable()
export class AmbiguityResolverAgent {
  private readonly logger = new Logger(AmbiguityResolverAgent.name);
  private chat: { spec: ProviderSpec; model: BaseChatModel } | null = null;

  constructor(
    private readonly appConfig: AppConfig,
    private readonly chatModels: ChatModelFactory,
    private readonly budget: AiBudgetService,
    private readonly toolbox: AmbiguityAgentToolbox,
    private readonly callLogger: LlmCallLogger,
  ) {}

  async resolve(
    state: ProcessingState,
    candidates: IndexedLocationPhrase[] = state.location.ambiguousHits,
  ): Promise<AmbiguityAgentDecision> {
    const allowedIds = new Set(candidates.map((item) => item.region.id));
    if (allowedIds.size < 2) {
      return unresolved('no_top_tier_tie');
    }
    const { spec, model } = this.chatModel();
    const maxSteps = this.appConfig.ai.agentMaxSteps();
    const [system, human] =
      await ambiguityResolutionPrompt.template.formatMessages({
        humanJson: stableSerialize(ambiguityInputOf(state, candidates)),
      });
    const usage = new LlmCallUsage();
    const log: AgentCallLogContext = {
      spec,
      rawMessageId: state.message.raw.id,
      system,
      human,
      answerTool: AMBIGUITY_ANSWER_TOOL,
      maxSteps,
      timeoutMs: this.appConfig.ai.timeoutMs(),
    };
    const run = new AbortController();
    const agent = this.buildAgent(state, { model, log, usage, run });
    let result: { messages: unknown[]; structuredResponse?: unknown };
    try {
      result = await agent.invoke(
        { messages: [human] },
        {
          recursionLimit: agentRecursionLimit(maxSteps),
          signal: run.signal,
          ...traceRunConfig({
            stage: TRACE_STAGES.ambiguityAgent,
            messages: [tracedMessageOf(state)],
            prompt: {
              id: AMBIGUITY_RESOLUTION_PROMPT_ID,
              version: AMBIGUITY_RESOLUTION_PROMPT_VERSION,
            },
            model: { provider: spec.kind, model: spec.model },
          }),
        },
      );
    } catch (error) {
      if (isRecursionLimitError(error)) {
        return unresolved('step_limit_exceeded');
      }
      throw knownErrorOf(error) ?? error;
    } finally {
      recordLlmUsage(state, usage);
    }
    recordLlmAnswer(state, { provider: spec.kind, model: spec.model });
    this.logRun(state, usage.calls, result.messages);
    return guardedDecision(
      result.structuredResponse,
      allowedIds,
      thinkingSummaryOf(result.messages),
    );
  }

  private buildAgent(
    state: ProcessingState,
    run: {
      model: BaseChatModel;
      log: AgentCallLogContext;
      usage: LlmCallUsage;
      run: AbortController;
    },
  ) {
    const toolbox: AgentToolSource = this.toolbox;
    return createAgent({
      model: run.model,
      tools: toolbox.toolsFor({
        rawMessageId: state.message.raw.id,
        sourceId: state.message.raw.sourceId,
        publishedAt: state.message.raw.publishedAt,
      }),
      systemPrompt: new SystemMessage({ content: run.log.system.content }),
      responseFormat: toolStrategy(this.answerSchema()),
      middleware: [this.budgetAndCallLog(state, run)],
    });
  }

  /**
   * Every model call of the run first takes a slot of the shared LLM budget
   * (the message's source and origin; the wait ends when the run is
   * aborted), then runs under its own `log.timeoutMs` and is written to the
   * per-call LLM log like any structured call. A call over its timeout
   * aborts the run, so the in-flight request is cancelled.
   */
  private budgetAndCallLog(
    state: ProcessingState,
    {
      log,
      usage,
      run,
    }: { log: AgentCallLogContext; usage: LlmCallUsage; run: AbortController },
  ) {
    const budgetRequest = {
      sourceId: state.message.raw.sourceId,
      ...llmBudgetOf(state),
    };
    const { budget, callLogger } = this;
    return createMiddleware({
      name: 'LlmBudgetAndCallLog',
      wrapModelCall: async (request, handler) => {
        usage.recordBudgetWait(await budget.acquire(budgetRequest, run.signal));
        usage.recordCall();
        const step = usage.calls;
        const startedAt = Date.now();
        try {
          const response = await withCallTimeout(
            Promise.resolve(handler(request)),
            run,
            new AiProviderTimeoutError(
              log.spec.kind,
              log.spec.model,
              log.timeoutMs,
            ),
          );
          callLogger.log(
            agentCallLogInput(log, {
              step,
              durationMs: Date.now() - startedAt,
              response,
            }),
          );
          return response;
        } catch (error) {
          callLogger.log(
            agentCallLogInput(log, {
              step,
              durationMs: Date.now() - startedAt,
              error,
            }),
          );
          throw error;
        }
      },
    });
  }

  /** The prompt's response schema (with or without evidence) as the answer tool. */
  private answerSchema() {
    const schema = this.appConfig.ai.includeEvidenceInResponse()
      ? ambiguityResolutionPrompt.responseSchema
      : ambiguityResolutionPrompt.responseSchemaWithoutEvidence;
    return schema.meta({
      title: AMBIGUITY_ANSWER_TOOL,
      description:
        'Final answer: the selected candidate regionId, or decision=unresolved with regionId=null.',
    });
  }

  private chatModel(): { spec: ProviderSpec; model: BaseChatModel } {
    if (!this.chat) {
      const ai = this.appConfig.ai;
      // Thinking summaries follow AI_INCLUDE_THINKING_SUMMARIES like the
      // structured calls do.
      const spec: ProviderSpec = {
        ...providerSpecFromConfig(ai, ai.provider(), ai.model()),
        thinkingSummaries: ai.includeThinkingSummaries(),
      };
      this.chat = { spec, model: this.chatModels.create(spec) };
    }
    return this.chat;
  }

  private logRun(
    state: ProcessingState,
    modelCalls: number,
    messages: unknown[],
  ): void {
    this.logger.debug(
      JSON.stringify({
        event: 'ambiguity_agent_run',
        rawMessageId: state.message.raw.id,
        modelCalls,
        tools: messages.flatMap((item) =>
          item instanceof ToolMessage && item.name !== AMBIGUITY_ANSWER_TOOL
            ? [item.name ?? 'unknown']
            : [],
        ),
      }),
    );
  }
}

/**
 * Validates the structured answer and applies the allowlist guard: only a
 * regionId from the candidate group is accepted. `thinkingSummary` is the
 * reasoning the model exposed with its final answer, when the provider
 * returns any.
 */
export function guardedDecision(
  answer: unknown,
  allowedIds: ReadonlySet<string>,
  thinkingSummary: string | null = null,
): AmbiguityAgentDecision {
  if (answer === undefined) {
    return unresolved('no_structured_answer', null, thinkingSummary);
  }
  const parsed = AmbiguityAgentDecisionSchema.safeParse(answer);
  if (!parsed.success) {
    return unresolved('invalid_model_response', null, thinkingSummary);
  }
  const evidence = parsed.data.evidence?.trim() || null;
  if (parsed.data.decision !== 'selected' || !parsed.data.regionId) {
    return unresolved('model_unresolved', evidence, thinkingSummary);
  }
  if (!allowedIds.has(parsed.data.regionId)) {
    return unresolved('region_id_not_in_candidates', evidence, thinkingSummary);
  }
  return {
    status: 'selected',
    regionId: parsed.data.regionId,
    thinkingSummary,
    evidence,
  };
}

function unresolved(
  reason: string,
  evidence: string | null = null,
  thinkingSummary: string | null = null,
): AmbiguityAgentDecision {
  return { status: 'unresolved', reason, thinkingSummary, evidence };
}

/**
 * Reasoning blocks of the model message that called the answer tool, if the
 * provider exposed any. The agent appends its own confirmation message after
 * the answer, so the last AI message is not the one that reasoned.
 */
function thinkingSummaryOf(messages: unknown[]): string | null {
  const answer = messages
    .filter((item): item is BaseMessage => item instanceof BaseMessage)
    .filter((item) => isAIMessage(item))
    .reverse()
    .find((item) =>
      item.tool_calls?.some((call) => call.name === AMBIGUITY_ANSWER_TOOL),
    );
  return answer ? extractThinkingSummary(answer) : null;
}

function isRecursionLimitError(error: unknown): boolean {
  return (
    error instanceof GraphRecursionError ||
    (error instanceof Error && error.name === 'GraphRecursionError')
  );
}
