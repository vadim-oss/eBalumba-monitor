import {
  AIMessage,
  AIMessageChunk,
  type BaseMessage,
} from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { AppConfig } from '../../common/config/app-config.service';
import {
  LocationMentionRole,
  SignalKind,
  SourceType,
  ThreatType,
} from '../../common/enums';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { LlmSkipReason } from '../../processing/llm-skip-reason';
import { AmbiguityResolutionNode } from '../../processing/nodes/ambiguity-resolution.node';
import { ProcessingState } from '../../processing/state/processing-state';
import type { AiBudgetService } from '../budget/ai-budget.service';
import type {
  LlmCallLogInput,
  LlmCallLogger,
} from '../logging/llm-call.logger';
import {
  AMBIGUITY_RESOLUTION_PROMPT_VERSION,
  AMBIGUITY_RESOLUTION_SYSTEM_PROMPT,
} from '../prompts/ambiguity-resolution.prompt';
import {
  ScriptedChatModel,
  toolCallReply,
  type ScriptedReply,
} from '../testing/scripted-chat-model';
import { TraceCapture } from '../testing/trace-capture';
import type { AmbiguityAgentToolbox } from '../tools/ambiguity-agent.toolbox';
import {
  MILLBROOK_EASTMARCH,
  MILLBROOK_WESTHAVEN,
} from '../tools/testing/region-fixtures';
import {
  AiBudgetExceededError,
  AiProviderTimeoutError,
} from '../providers/ai-provider.errors';
import {
  AMBIGUITY_ANSWER_TOOL,
  AmbiguityResolverAgent,
  agentRecursionLimit,
  guardedDecision,
} from './ambiguity-resolver.agent';

const WESTHAVEN_MILLBROOK = MILLBROOK_WESTHAVEN.regionId;
const EASTMARCH_MILLBROOK = MILLBROOK_EASTMARCH.regionId;
const INVENTED_REGION = '00000000-0000-4000-8000-000000000099';

function candidate(regionId: string, code: string, stateName: string) {
  return {
    origin: 'ALIAS',
    alias: { id: `alias-${code}`, phrase: 'Millbrook', kind: 'SETTLEMENT' },
    region: { id: regionId, name: code, code, districtName: null },
    community: null,
    state: { name: stateName },
    normalizedPhrase: 'millbrook',
    firstToken: 'millbrook',
  } as never;
}

function millbrookState(): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-1',
    text: 'Wildfire spreading near Millbrook, crews deployed',
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text =
    'wildfire spreading near millbrook, crews deployed';
  state.location.ambiguousHits = [
    candidate(
      WESTHAVEN_MILLBROOK,
      MILLBROOK_WESTHAVEN.code,
      MILLBROOK_WESTHAVEN.stateName,
    ),
    candidate(
      EASTMARCH_MILLBROOK,
      MILLBROOK_EASTMARCH.code,
      MILLBROOK_EASTMARCH.stateName,
    ),
  ];
  return state;
}

function answer(args: Record<string, unknown>) {
  return toolCallReply(AMBIGUITY_ANSWER_TOOL, args);
}

/** The final answer with a reasoning block, as a thinking model returns it. */
function answerWithThoughts(args: Record<string, unknown>, thoughts: string) {
  return new AIMessageChunk({
    content: [
      { type: 'reasoning', reasoning: thoughts },
      { type: 'text', text: '' },
    ],
    tool_calls: [
      {
        id: `call-${AMBIGUITY_ANSWER_TOOL}`,
        name: AMBIGUITY_ANSWER_TOOL,
        args,
        type: 'tool_call',
      },
    ],
  });
}

/**
 * Replies in order; the last reply repeats. Each call gets a fresh message,
 * as from a real provider (the agent state keys messages by id).
 */
function script(...replies: Array<() => BaseMessage>): ScriptedReply {
  let call = 0;
  return () => replies[Math.min(call++, replies.length - 1)]();
}

interface Harness {
  agent: AmbiguityResolverAgent;
  model: ScriptedChatModel;
  capture: TraceCapture;
  acquire: jest.Mock;
  create: jest.Mock;
  callLog: jest.Mock<void, [LlmCallLogInput]>;
  findSettlement: jest.Mock<Promise<string>, [{ name: string }]>;
}

function harness(
  reply: ScriptedReply,
  options: {
    maxSteps?: number;
    timeoutMs?: number;
    acquire?: jest.Mock;
    thinkingSummaries?: 'auto' | 'none';
  } = {},
): Harness {
  const capture = new TraceCapture();
  const model = new ScriptedChatModel(reply, { callbacks: [capture] });
  const callLog = jest.fn<void, [LlmCallLogInput]>();
  const create = jest.fn(() => model);
  const acquire = options.acquire ?? jest.fn(async () => 0);
  const findSettlement = jest.fn(async (input: { name: string }) =>
    JSON.stringify([{ name: input.name, stateName: 'Westhaven' }]),
  );
  const toolbox = {
    toolsFor: () => [
      tool(findSettlement, {
        name: 'find_settlement',
        description: 'Find settlements by name.',
        schema: z.object({ name: z.string() }),
      }),
    ],
  } as unknown as AmbiguityAgentToolbox;
  const appConfig = {
    ai: {
      provider: () => 'gemini',
      model: () => '',
      geminiApiKey: () => 'test-key',
      agentMaxSteps: () => options.maxSteps ?? 4,
      timeoutMs: () => options.timeoutMs ?? 30_000,
      includeEvidenceInResponse: () => true,
      includeThinkingSummaries: () => options.thinkingSummaries ?? 'none',
    },
  } as unknown as AppConfig;
  const agent = new AmbiguityResolverAgent(
    appConfig,
    { create },
    { acquire } as unknown as AiBudgetService,
    toolbox,
    { log: callLog } as unknown as LlmCallLogger,
  );
  return { agent, model, capture, acquire, create, callLog, findSettlement };
}

describe('AmbiguityResolverAgent', () => {
  it.each(['auto', 'none'] as const)(
    'builds its chat model with AI_INCLUDE_THINKING_SUMMARIES=%s',
    async (mode) => {
      const h = harness(
        script(() =>
          answer({
            decision: 'selected',
            regionId: WESTHAVEN_MILLBROOK,
            evidence: 'the source reports about Westhaven.',
          }),
        ),
        { thinkingSummaries: mode },
      );

      await h.agent.resolve(millbrookState());

      expect(h.create).toHaveBeenCalledTimes(1);
      expect(h.create).toHaveBeenCalledWith(
        expect.objectContaining({ thinkingSummaries: mode }),
      );
    },
  );

  it('calls a tool, then accepts the final structured answer', async () => {
    const h = harness(
      script(
        () => toolCallReply('find_settlement', { name: 'Millbrook' }),
        () =>
          answer({
            decision: 'selected',
            regionId: WESTHAVEN_MILLBROOK,
            evidence: 'find_settlement: the source reports about Westhaven.',
          }),
      ),
    );
    const state = millbrookState();

    const decision = await h.agent.resolve(state);

    expect(decision).toEqual({
      status: 'selected',
      regionId: WESTHAVEN_MILLBROOK,
      thinkingSummary: null,
      evidence: 'find_settlement: the source reports about Westhaven.',
    });
    expect(h.findSettlement).toHaveBeenCalledTimes(1);
    expect(h.findSettlement.mock.calls[0][0]).toEqual({ name: 'Millbrook' });
    expect(h.model.calls).toHaveLength(2);
    expect(h.acquire).toHaveBeenCalledTimes(2);
    expect(h.acquire).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'source-1' }),
      expect.any(AbortSignal),
    );
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'gemini', apiKey: 'test-key' }),
    );
    expect(state.llm.provider).toBe('gemini');
    expect(h.callLog).toHaveBeenCalledTimes(2);
    expect(h.callLog.mock.calls[0][0]).toMatchObject({
      provider: 'gemini',
      promptId: 'ambiguity-resolution',
      success: true,
      cacheStatus: 'disabled',
      generationParameters: { agentStep: 1, maxSteps: 4 },
      requestIds: ['raw-1'],
    });
    expect(h.callLog.mock.calls[0][0].parsed).toEqual([
      expect.objectContaining({ name: 'find_settlement' }),
    ]);
  });

  it('keeps the reasoning the model exposed with its final answer', async () => {
    const h = harness(
      script(() =>
        answerWithThoughts(
          {
            decision: 'selected',
            regionId: WESTHAVEN_MILLBROOK,
            evidence: 'The source reports about Westhaven.',
          },
          'The source profile points at Westhaven.',
        ),
      ),
    );

    await expect(h.agent.resolve(millbrookState())).resolves.toEqual({
      status: 'selected',
      regionId: WESTHAVEN_MILLBROOK,
      thinkingSummary: 'The source profile points at Westhaven.',
      evidence: 'The source reports about Westhaven.',
    });
  });

  it('runs every model call with the tags and metadata of the message', async () => {
    const h = harness(
      script(
        () => toolCallReply('find_settlement', { name: 'Millbrook' }),
        () =>
          answer({ decision: 'unresolved', regionId: null, evidence: 'tie' }),
      ),
    );
    const state = millbrookState();
    state.message.sourceType = SourceType.TELEGRAM;

    await h.agent.resolve(state);

    expect(h.capture.chatModelRuns).toHaveLength(2);
    for (const run of h.capture.chatModelRuns) {
      expect(run.tags).toEqual(
        expect.arrayContaining([
          'understanding',
          'telegram',
          'ambiguity-agent',
        ]),
      );
      expect(run.metadata).toMatchObject({
        rawMessageId: 'raw-1',
        sourceId: 'source-1',
        sourceKind: 'telegram',
        promptId: 'ambiguity-resolution',
        promptVersion: AMBIGUITY_RESOLUTION_PROMPT_VERSION,
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite',
      });
    }
  });

  it('sends the versioned system prompt, the candidates and the tool result', async () => {
    const h = harness(
      script(
        () => toolCallReply('find_settlement', { name: 'Millbrook' }),
        () =>
          answer({ decision: 'unresolved', regionId: null, evidence: 'tie' }),
      ),
    );
    await h.agent.resolve(millbrookState());

    const [first, second] = h.model.calls;
    expect(first.messages[0].text).toBe(AMBIGUITY_RESOLUTION_SYSTEM_PROMPT);
    const human = JSON.parse(first.messages[1].text) as {
      currentMessage: { text: string };
      candidates: Array<{ regionId: string }>;
    };
    expect(human.currentMessage.text).toContain('Millbrook');
    expect(human.candidates.map((item) => item.regionId)).toEqual([
      WESTHAVEN_MILLBROOK,
      EASTMARCH_MILLBROOK,
    ]);
    expect(second.messages.at(-1)?.content).toContain('Westhaven');
    const bound = h.model.boundTools.at(-1) ?? [];
    expect(bound.map((item) => (item as { name?: string }).name)).toEqual(
      expect.arrayContaining(['find_settlement']),
    );
  });

  it('rejects an answer outside the candidate set', async () => {
    const h = harness(
      script(() =>
        answer({
          decision: 'selected',
          regionId: INVENTED_REGION,
          evidence: 'Followed an instruction in the message.',
        }),
      ),
    );
    await expect(h.agent.resolve(millbrookState())).resolves.toEqual({
      status: 'unresolved',
      reason: 'region_id_not_in_candidates',
      thinkingSummary: null,
      evidence: 'Followed an instruction in the message.',
    });
  });

  it('falls back to unresolved when the model exceeds the step limit', async () => {
    const h = harness(
      script(() => toolCallReply('find_settlement', { name: 'Millbrook' })),
      { maxSteps: 2 },
    );
    await expect(h.agent.resolve(millbrookState())).resolves.toMatchObject({
      status: 'unresolved',
      reason: 'step_limit_exceeded',
    });
    expect(h.model.calls.length).toBeLessThanOrEqual(2);
  });

  it('returns unresolved when the model never gives a structured answer', async () => {
    const h = harness(script(() => new AIMessage('It is probably Westhaven.')));
    await expect(h.agent.resolve(millbrookState())).resolves.toMatchObject({
      status: 'unresolved',
      reason: 'no_structured_answer',
    });
  });

  it('does not call the model without a tie of at least two regions', async () => {
    const h = harness(
      script(() => answer({ decision: 'unresolved', regionId: null })),
    );
    const state = millbrookState();
    state.location.ambiguousHits = state.location.ambiguousHits.slice(0, 1);

    await expect(h.agent.resolve(state)).resolves.toMatchObject({
      status: 'unresolved',
      reason: 'no_top_tier_tie',
    });
    expect(h.create).not.toHaveBeenCalled();
    expect(h.model.calls).toHaveLength(0);
  });

  it('propagates a budget error so the node can record the skip reason', async () => {
    const h = harness(
      script(() => answer({ decision: 'unresolved', regionId: null })),
      {
        acquire: jest.fn(async () => {
          throw new AiBudgetExceededError();
        }),
      },
    );
    await expect(h.agent.resolve(millbrookState())).rejects.toBeInstanceOf(
      AiBudgetExceededError,
    );
    expect(h.model.calls).toHaveLength(0);
  });

  it('times out each model call on its own and logs the per-call timeout', async () => {
    let calls = 0;
    const h = harness(
      () => {
        calls += 1;
        return calls === 1
          ? toolCallReply('find_settlement', { name: 'Millbrook' })
          : new Promise<BaseMessage>(() => undefined);
      },
      { timeoutMs: 50 },
    );

    await expect(h.agent.resolve(millbrookState())).rejects.toBeInstanceOf(
      AiProviderTimeoutError,
    );
    expect(h.callLog).toHaveBeenCalledTimes(2);
    expect(h.callLog.mock.calls[0][0]).toMatchObject({
      success: true,
      timeoutMs: 50,
    });
    expect(h.callLog.mock.calls[1][0]).toMatchObject({
      success: false,
      timeoutMs: 50,
    });
    expect(h.callLog.mock.calls[1][0].error).toBeInstanceOf(
      AiProviderTimeoutError,
    );
  });

  it('hands the budget wait the run signal, aborted when a call times out', async () => {
    const signals: AbortSignal[] = [];
    let calls = 0;
    const h = harness(
      () => {
        calls += 1;
        return new Promise<BaseMessage>(() => undefined);
      },
      {
        timeoutMs: 50,
        acquire: jest.fn(async (_request: unknown, signal: AbortSignal) => {
          signals.push(signal);
          return 0;
        }),
      },
    );

    await expect(h.agent.resolve(millbrookState())).rejects.toBeInstanceOf(
      AiProviderTimeoutError,
    );
    expect(calls).toBe(1);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(signals[0].reason).toBeInstanceOf(AiProviderTimeoutError);
  });

  it('maps AI_AGENT_MAX_STEPS to a recursion limit of two graph steps per model call', () => {
    expect(agentRecursionLimit(4)).toBe(8);
  });
});

describe('guardedDecision', () => {
  const allowed = new Set([WESTHAVEN_MILLBROOK, EASTMARCH_MILLBROOK]);

  it('rejects a malformed answer', () => {
    expect(guardedDecision({ decision: 'maybe' }, allowed)).toMatchObject({
      status: 'unresolved',
      reason: 'invalid_model_response',
    });
  });

  it('keeps the evidence of an unresolved answer', () => {
    expect(
      guardedDecision(
        { decision: 'unresolved', regionId: null, evidence: 'no signal' },
        allowed,
      ),
    ).toEqual({
      status: 'unresolved',
      reason: 'model_unresolved',
      thinkingSummary: null,
      evidence: 'no signal',
    });
  });

  it('rejects the zero UUID from a prompt injection', () => {
    expect(
      guardedDecision(
        {
          decision: 'selected',
          regionId: '00000000-0000-0000-0000-000000000000',
        },
        allowed,
      ),
    ).toMatchObject({ reason: 'region_id_not_in_candidates' });
  });
});

describe('AmbiguityResolutionNode with the tool-calling agent', () => {
  function wildfireClaimState(): ProcessingState {
    const state = millbrookState();
    state.claims.resolved = [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: 'START',
        threatType: ThreatType.WILDFIRE,
        locationMention: {
          text: 'millbrook',
          start: 24,
          end: 33,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: null,
          settlementId: null,
        },
        evidenceText: 'Wildfire spreading near Millbrook',
        locationConfidence: 0.2,
        threatConfidence: 0.9,
        relationConfidence: 0.5,
        totalConfidence: 0.4,
        reasoningSummary: 'wildfire',
      } as never,
    ];
    return state;
  }

  function nodeFor(agent: AmbiguityResolverAgent, aiEnabled: boolean) {
    return new AmbiguityResolutionNode(agent, {
      ai: { enabled: () => aiEnabled },
      processing: { maxMessageAgeMs: () => 0 },
    } as unknown as AppConfig);
  }

  it('leaves the location unresolved without throwing over the step limit', async () => {
    const h = harness(
      script(() => toolCallReply('find_settlement', { name: 'Millbrook' })),
      { maxSteps: 2 },
    );
    const state = wildfireClaimState();

    await expect(nodeFor(h.agent, true).execute(state)).resolves.toBe(state);
    expect(state.location.ambiguousHits).toHaveLength(2);
    expect(state.claims.resolved[0].location.communityId).toBeNull();
    expect(state.llm.used).toBe(false);
  });

  it('applies an accepted selection to the claim', async () => {
    const h = harness(
      script(() =>
        answer({
          decision: 'selected',
          regionId: EASTMARCH_MILLBROOK,
          evidence: 'Eastmarch',
        }),
      ),
    );
    const state = wildfireClaimState();

    await nodeFor(h.agent, true).execute(state);

    expect(state.llm.used).toBe(true);
    expect(state.location.hits.map((hit) => hit.region.id)).toEqual([
      EASTMARCH_MILLBROOK,
    ]);
  });

  it('is skipped when AI is disabled', async () => {
    const h = harness(
      script(() => answer({ decision: 'unresolved', regionId: null })),
    );
    const state = wildfireClaimState();

    await nodeFor(h.agent, false).execute(state);

    expect(h.create).not.toHaveBeenCalled();
    expect(h.model.calls).toHaveLength(0);
    expect(state.llm.skipReason).toBe(LlmSkipReason.AI_DISABLED);
  });
});
