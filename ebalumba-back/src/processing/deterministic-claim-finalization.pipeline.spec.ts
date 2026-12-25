import {
  MessageClass,
  MessageDecision,
  ProcessingPath,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  SourceType,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { rawMessageRepositoryMock } from './testing/raw-message-repository.fixture';
import { Signal } from '../threat/entities/signal.entity';
import { ConfidenceService } from '../threat/confidence.service';
import type { RagLocalResolutionService } from '../rag/rag-local-resolution.service';
import { emptyRagQuery } from './testing/rag-local-resolution.fixture';
import { seededLocationAliasIndexService } from '../geo/testing/seeded-location-alias-index.fixture';
import { threatGraphFromParts } from './testing/threat-graph.fixture';
import { ProcessingState } from './state/processing-state';
import type { RawMessageReplyContext } from './state/processing-state';
import { NormalizeMessageNode } from './nodes/normalize-message.node';
import { DeterministicExtractionNode } from './nodes/deterministic-extraction.node';
import { LookupAliasesNode } from './nodes/lookup-aliases.node';
import { ResolveLocationNode } from './nodes/resolve-location.node';
import { LinkClaimsNode } from './nodes/link-claims.node';
import { LocalRagResolutionNode } from './nodes/local-rag-resolution.node';
import { ClaimLinkingNode } from './nodes/claim-linking.node';
import { ClassifyThreatNode } from './nodes/classify-threat.node';
import { AmbiguityResolutionNode } from './nodes/ambiguity-resolution.node';
import { CalculateConfidenceNode } from './nodes/calculate-confidence.node';
import { ValidateNode } from './nodes/validate.node';
import { DeterministicClaimRejection } from './claims/deterministic-claim-gate';
import { extractionSnapshot } from './message-understanding.service';
import { restoreProcessingStateFromRun } from './restore-processing-state';
import type { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { AmbiguityResolverAgent } from '../ai/agents/ambiguity-resolver.agent';
import { AMBIGUITY_ANSWER_TOOL } from '../ai/agents/ambiguity-resolver.agent';
import type { AiBudgetService } from '../ai/budget/ai-budget.service';
import type { LlmCallLogger } from '../ai/logging/llm-call.logger';
import {
  ScriptedChatModel,
  toolCallReply,
} from '../ai/testing/scripted-chat-model';
import type { AmbiguityAgentToolbox } from '../ai/tools/ambiguity-agent.toolbox';
import { tool } from '@langchain/core/tools';
import { HumanMessage, type BaseMessage } from '@langchain/core/messages';
import { z } from 'zod';
import { shouldPersistClaim } from './claims/should-persist-claim';

const TORNADO =
  'tornado spotted near Riverton heading toward Lakeshire Harbour';

/**
 * The understanding pipeline with the real deterministic nodes over the
 * seeded Arcadia index, AI disabled, and Local RAG auto-resolve on (so a
 * skipped RAG call is observable).
 */
function buildGraph(
  options: {
    deterministicFinalizeEnabled?: boolean;
    replyChain?: RawMessageReplyContext[];
    /** A real tool-calling agent; its presence turns AI on. */
    agent?: (appConfig: AppConfig) => AmbiguityResolverAgent;
  } = {},
) {
  const appConfig = {
    ai: {
      enabled: () => options.agent != null,
      provider: () => 'gemini',
      model: () => '',
      geminiApiKey: () => 'test-key',
      agentMaxSteps: () => 4,
      timeoutMs: () => 30_000,
      includeEvidenceInResponse: () => true,
      includeThinkingSummaries: () => 'none',
    },
    rag: { autoResolveEnabled: () => true },
    processing: {
      maxMessageAgeMs: () => 30 * 60_000,
      deterministicFinalizeEnabled: () =>
        options.deterministicFinalizeEnabled ?? true,
    },
  } as unknown as AppConfig;
  const index = seededLocationAliasIndexService();
  const resolveFromState = jest.fn(() =>
    Promise.resolve({
      decision: RagShadowGateDecision.REJECTED,
      claims: [],
      reasons: ['no_verified_neighbours'],
      neighbors: [],
      corpusRevision: 0,
      evaluatorVersion: '1',
      gateConfigHash: 'gate',
      durationMs: 0,
    }),
  );
  const understand = jest.fn();
  const resolveAmbiguity = jest.fn();
  const persistFromState = jest.fn((state: ProcessingState) =>
    Promise.resolve(
      state.claims.resolved.map(
        (claim, position) =>
          ({
            id: `signal-${position}`,
            kind: claim.kind,
            threatType: claim.threatType,
            resolutionMethod: state.decision.resolutionMethod,
          }) as Signal,
      ),
    ),
  );
  const recorded: ProcessingState[] = [];
  const graph = threatGraphFromParts({
    logger: { log: jest.fn(), error: jest.fn() },
    sources: {
      findById: () =>
        Promise.resolve({
          id: 'northfield-watch-id',
          trustWeight: 0.6,
          defaultRegionId: 'NORTHFIELD',
          isOfficial: false,
          type: SourceType.HTTP_API,
          externalId: 'northfield-watch',
        }),
    },
    rawMessageContext: {
      loadReplyContextChain: () =>
        Promise.resolve({
          status: options.replyChain ? 'resolved' : 'none',
          chain: options.replyChain ?? [],
          loadedDepth: options.replyChain?.length ?? 0,
          loadedMessages: options.replyChain?.length ?? 0,
          totalChars: 0,
          stopReason: 'ROOT',
          truncated: false,
          missingAncestor: false,
        }),
    },
    messageUnderstanding: {
      recordFromState: (state: ProcessingState) => {
        recorded.push(state);
        state.message.runId = 'run-1';
        return Promise.resolve({ id: 'run-1' });
      },
    },
    processingLock: {
      withLock: (_id: string, work: () => Promise<unknown>) => work(),
    },
    structureMatching: {
      match: (state: ProcessingState) => {
        state.decision.deterministicFinalizationReason =
          'no_assigned_contracts';
        return Promise.resolve();
      },
    },
    normalize: new NormalizeMessageNode(),
    extract: new DeterministicExtractionNode(),
    lookupAliases: new LookupAliasesNode(index),
    resolveLocation: new ResolveLocationNode(index),
    linkClaims: new LinkClaimsNode(appConfig),
    localRag: new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      appConfig,
    ),
    llmClaimLinking: new ClaimLinkingNode({ understand } as never, appConfig),
    classify: new ClassifyThreatNode(),
    ambiguityAgent: new AmbiguityResolutionNode(
      options.agent?.(appConfig) ??
        ({ resolve: resolveAmbiguity } as unknown as AmbiguityResolverAgent),
      appConfig,
    ),
    confidence: new CalculateConfidenceNode(new ConfidenceService()),
    validate: new ValidateNode(),
    signals: { persistFromState },
    aggregation: { aggregate: () => Promise.resolve([]) },
    sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
    rawMessages: rawMessageRepositoryMock(),
    retraction: { retractFromRawMessage: () => Promise.resolve([]) },
  });
  return {
    graph,
    resolveFromState,
    understand,
    resolveAmbiguity,
    persistFromState,
    recorded,
  };
}

function message(
  text: string,
  overrides: Partial<RawMessage> = {},
): RawMessage {
  return {
    id: 'raw-1',
    sourceId: 'northfield-watch-id',
    externalMessageId: '1',
    text,
    publishedAt: new Date(),
    replyToExternalMessageId: null,
    ...overrides,
  } as RawMessage;
}

describe('deterministic claim finalization (AI disabled, seeded Arcadia)', () => {
  it('finalizes the tornado message without Local RAG or the LLM', async () => {
    const { graph, resolveFromState, understand, persistFromState } =
      buildGraph();

    const state = await graph.run(message(TORNADO));

    expect(state.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(state.decision.deterministicFinalizationEligible).toBe(true);
    expect(state.claims.gateRejection).toBeNull();
    expect(state.claims.needLlm).toBe(false);
    expect(state.llm.skipReason).toBeNull();
    expect(state.decision.messageDecision).toBe(MessageDecision.ACTIONABLE);
    expect(state.decision.messageClass).toBe(MessageClass.THREAT);
    expect(resolveFromState).not.toHaveBeenCalled();
    expect(understand).not.toHaveBeenCalled();
    expect(
      state.claims.resolved.map((claim) => [
        claim.kind,
        claim.action,
        claim.threatType,
        claim.location.communityId,
      ]),
    ).toEqual([
      [
        SignalKind.THREAT,
        ThreatAction.START,
        ThreatType.STORM_TORNADO,
        'RIVERTON',
      ],
      [
        SignalKind.THREAT,
        ThreatAction.START,
        ThreatType.STORM_TORNADO,
        'LAKESHIRE_HARBOUR',
      ],
    ]);
    // Confidence stays deterministic: source weight x min(location, threat).
    for (const claim of state.claims.resolved) {
      expect(claim.totalConfidence).toBeGreaterThan(0);
      expect(claim.totalConfidence).toBeLessThanOrEqual(0.6);
    }
    const signals = (await persistFromState.mock.results[0]?.value) as Signal[];
    expect(signals.map((signal) => signal.resolutionMethod)).toEqual([
      ResolutionMethod.DETERMINISTIC,
      ResolutionMethod.DETERMINISTIC,
    ]);
  });

  it('leaves a Millbrook message to the existing path (top-tier tie)', async () => {
    const { graph, resolveFromState, persistFromState } = buildGraph();

    const state = await graph.run(message('tornado spotted near Millbrook'));

    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.AMBIGUOUS_LOCATION,
    );
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
    expect(state.decision.resolutionMethod).not.toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(state.claims.needLlm).toBe(true);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(state.claims.resolved).toEqual([]);
    expect(persistFromState.mock.calls[0]?.[0].claims.resolved).toEqual([]);
  });

  it('leaves two unrelated hazard types to the existing path', async () => {
    const { graph, resolveFromState } = buildGraph();

    const state = await graph.run(
      message('flash flood in Riverton; wildfire near Lakeshire Harbour'),
    );

    expect(state.claims.hints.map((claim) => claim.threatType).sort()).toEqual([
      ThreatType.FLOOD_FLASH,
      ThreatType.WILDFIRE,
    ]);
    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.MULTIPLE_HAZARD_TYPES,
    );
    expect(state.claims.resolved).toEqual([]);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
  });

  it('leaves a reply that depends on its parent to the existing path', async () => {
    const { graph, resolveFromState } = buildGraph({
      replyChain: [
        {
          rawMessageId: 'raw-parent',
          externalMessageId: '1',
          text: TORNADO,
          publishedAt: new Date(),
          depth: 1,
          relation: 'REPLY',
          locationMentions: [],
        },
      ],
    });

    const state = await graph.run(
      message('same place, now hail', {
        id: 'raw-2',
        externalMessageId: '2',
        replyToExternalMessageId: '1',
      }),
    );

    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.REPLY_CONTEXT,
    );
    expect(state.decision.resolutionMethod).not.toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(state.claims.needLlm).toBe(true);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
  });

  it('leaves reply phrasing without a reply link to the existing path', async () => {
    const { graph } = buildGraph();

    const state = await graph.run(message('same place, now hail'));

    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.REPLY_REFERENCE,
    );
    expect(state.claims.resolved).toEqual([]);
  });

  it('keeps the tornado message on the RAG / LLM path when disabled', async () => {
    const { graph, resolveFromState } = buildGraph({
      deterministicFinalizeEnabled: false,
    });

    const state = await graph.run(message(TORNADO));

    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.DISABLED,
    );
    expect(state.claims.resolved).toEqual([]);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
  });

  it('records the gate in the run and restores DETERMINISTIC for downstream retries', async () => {
    const { graph, recorded } = buildGraph();

    const state = await graph.run(message(TORNADO));
    const rejected = await buildGraph().graph.run(
      message('tornado spotted near Millbrook'),
    );

    expect(recorded).toHaveLength(1);
    expect(extractionSnapshot(state)).toMatchObject({
      deterministicClaimRejection: null,
    });
    expect(extractionSnapshot(rejected)).toMatchObject({
      deterministicClaimRejection:
        DeterministicClaimRejection.AMBIGUOUS_LOCATION,
    });
    const restored = restoreProcessingStateFromRun(message(TORNADO), {
      id: 'run-1',
      resolvedClaims: state.claims.resolved,
      rejectedClaims: [],
      claimsNeedLlm: false,
      claimsLinkReason: state.claims.linkReason,
      llmSkipReason: null,
      messageDecision: state.decision.messageDecision,
      messageClass: state.decision.messageClass,
      decisionConfidence: 1,
      unknownMentions: [],
      llmProvider: null,
      processingPath: ProcessingPath.DETERMINISTIC,
      currentMessageSnapshot: {},
      deterministicFinalizationEligible: true,
      deterministicFinalizationReason:
        state.decision.deterministicFinalizationReason,
    } as unknown as MessageUnderstandingRun);
    expect(restored.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(restored.claims.resolved).toHaveLength(2);
  });
});

interface Candidate {
  regionId: string;
  stateName: string | null;
}

/** Candidates the agent was given, read from its human message. */
function candidatesOf(messages: BaseMessage[]): Candidate[] {
  const human = messages.find((message) => message instanceof HumanMessage);
  return (JSON.parse(human?.text ?? '{}') as { candidates: Candidate[] })
    .candidates;
}

/**
 * The scripted model looks the place up, checks the hierarchy of the
 * Westhaven candidate, then selects it.
 */
function scriptedWesthavenPick(): ScriptedChatModel {
  let call = 0;
  return new ScriptedChatModel((messages) => {
    call += 1;
    const westhaven = candidatesOf(messages).find(
      (candidate) => candidate.stateName === 'Westhaven',
    );
    if (call === 1) {
      return toolCallReply('find_settlement', { name: 'Millbrook' });
    }
    if (call === 2) {
      return toolCallReply('get_region_hierarchy', {
        regionId: westhaven?.regionId,
      });
    }
    return toolCallReply(AMBIGUITY_ANSWER_TOOL, {
      decision: 'selected',
      regionId: westhaven?.regionId,
      evidence: 'find_settlement + get_region_hierarchy: Westhaven Millbrook.',
    });
  });
}

describe('ambiguity agent on a tie-only message (AI enabled, seeded Arcadia)', () => {
  it('resolves "tornado near Millbrook" with tools into an AGENT signal', async () => {
    const model = scriptedWesthavenPick();
    const lookups: string[] = [];
    const lookupTool = (name: string, schema: z.ZodObject) =>
      tool(
        (input) => {
          lookups.push(`${name}:${JSON.stringify(input)}`);
          return JSON.stringify([
            { name: 'Millbrook', stateName: 'Westhaven' },
          ]);
        },
        { name, description: name, schema },
      );
    const toolbox = {
      toolsFor: () => [
        lookupTool('find_settlement', z.object({ name: z.string() })),
        lookupTool('get_region_hierarchy', z.object({ regionId: z.string() })),
      ],
    } as unknown as AmbiguityAgentToolbox;
    const { graph, resolveFromState, understand, persistFromState } =
      buildGraph({
        agent: (appConfig) =>
          new AmbiguityResolverAgent(
            appConfig,
            { create: () => model },
            { acquire: () => Promise.resolve() } as unknown as AiBudgetService,
            toolbox,
            { log: jest.fn() } as unknown as LlmCallLogger,
          ),
      });

    const state = await graph.run(message('tornado spotted near Millbrook'));

    expect(lookups).toEqual([
      'find_settlement:{"name":"Millbrook"}',
      'get_region_hierarchy:{"regionId":"WESTMOOR"}',
    ]);
    expect(resolveFromState).not.toHaveBeenCalled();
    expect(understand).not.toHaveBeenCalled();
    expect(state.claims.gateRejection).toBe(
      DeterministicClaimRejection.AMBIGUOUS_LOCATION,
    );
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.AGENT);
    expect(state.decision.messageDecision).toBe(MessageDecision.ACTIONABLE);
    expect(
      state.claims.resolved.map((claim) => [
        claim.action,
        claim.threatType,
        claim.location.communityId,
      ]),
    ).toEqual([[ThreatAction.START, ThreatType.STORM_TORNADO, 'WESTMOOR']]);
    expect(state.location.resolution?.method).toBe('AMBIGUITY_AGENT');
    const signals = (await persistFromState.mock.results[0]?.value) as Signal[];
    expect(signals.map((signal) => signal.resolutionMethod)).toEqual([
      ResolutionMethod.AGENT,
    ]);
  });

  it('leaves the tie unresolved without a signal when the agent gives up', async () => {
    const model = new ScriptedChatModel(() =>
      toolCallReply('find_settlement', { name: 'Millbrook' }),
    );
    const { graph, resolveFromState, understand } = buildGraph({
      agent: (appConfig) =>
        new AmbiguityResolverAgent(
          appConfig,
          { create: () => model },
          { acquire: () => Promise.resolve() } as unknown as AiBudgetService,
          {
            toolsFor: () => [
              tool(() => '[]', {
                name: 'find_settlement',
                description: 'find',
                schema: z.object({ name: z.string() }),
              }),
            ],
          } as unknown as AmbiguityAgentToolbox,
          { log: jest.fn() } as unknown as LlmCallLogger,
        ),
    });

    const state = await graph.run(message('tornado spotted near Millbrook'));

    expect(resolveFromState).not.toHaveBeenCalled();
    expect(understand).not.toHaveBeenCalled();
    expect(state.decision.messageDecision).toBe(MessageDecision.UNRESOLVED);
    expect(state.claims.resolved[0]?.location.communityId).toBeNull();
    expect(state.location.resolution?.ambiguousCandidates[0]?.reason).toBe(
      'ambiguity_agent:step_limit_exceeded',
    );
    expect(state.claims.resolved.some(shouldPersistClaim)).toBe(false);
  });
});
