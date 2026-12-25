import {
  InputContractKind,
  MessageClass,
  MessageDecision,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  SourceType,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { threatGraphFromParts } from './testing/threat-graph.fixture';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { rawMessageRepositoryMock } from './testing/raw-message-repository.fixture';
import { ProcessingState } from './state/processing-state';
import { LinkClaimsNode } from './nodes/link-claims.node';
import { LocalRagResolutionNode } from './nodes/local-rag-resolution.node';
import { ClaimLinkingNode } from './nodes/claim-linking.node';
import { ClassifyThreatNode } from './nodes/classify-threat.node';
import { Signal } from '../threat/entities/signal.entity';
import { AppConfig } from '../common/config/app-config.service';
import type { RagLocalResolutionService } from '../rag/rag-local-resolution.service';
import { emptyRagQuery } from './testing/rag-local-resolution.fixture';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { DETERMINISTIC_FINALIZE_ON } from './testing/processing-config.fixture';

const passThroughLock = {
  withLock: async (_id: string, work: () => Promise<unknown>) => work(),
};

function persistableClaim(): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    locationMention: {
      text: 'highmoor',
      start: 12,
      end: 20,
      role: 'TARGET',
    },
    location: {
      countryId: null,
      stateId: 'state-highmoor',
      communityId: null,
      settlementId: null,
    },
    evidenceText: 'wildfire in highmoor',
    locationConfidence: 1,
    threatConfidence: 1,
    relationConfidence: 1,
    totalConfidence: 1,
    reasoningSummary: 'WIRE_STATUS_V1',
    movementDirection: null,
    locationSource: 'CURRENT',
    contextRelation: 'NONE',
    mentionedModels: [],
  } as ResolvedClaim;
}

function emptyReplyChainLookup() {
  return {
    status: 'none' as const,
    chain: [],
    loadedDepth: 0,
    loadedMessages: 0,
    totalChars: 0,
    stopReason: 'ROOT' as const,
    truncated: false,
    missingAncestor: false,
  };
}

describe('trusted structured deterministic finalization', () => {
  function buildGraph(params: {
    isOfficial?: boolean;
    sourceType?: SourceType;
    sourceExternalId?: string;
    ragDecision?: RagShadowGateDecision;
    ragClaims?: unknown[];
    persistFromState?: jest.Mock<Promise<Signal[]>, [ProcessingState]>;
    matching?: (state: ProcessingState) => Promise<void> | void;
  }) {
    const resolveFromState = jest.fn(async () => ({
      decision: params.ragDecision ?? RagShadowGateDecision.REJECTED,
      claims: params.ragClaims ?? [],
      reasons: ['test'],
      neighbors: [],
      skeletonConsensus: null,
      conflictingSkeletonMargin: null,
      corpusRevision: 1,
      evaluatorVersion: '2',
      gateConfigHash: 'h',
      durationMs: 1,
      contextRepresentation: 'q',
      messageClass:
        params.ragDecision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE
          ? MessageClass.WEATHER
          : MessageClass.THREAT,
    }));
    const understand = jest.fn(async () => ({
      decision: MessageDecision.ACTIONABLE,
      messageClass: MessageClass.THREAT,
      decisionConfidence: 0.9,
      claims: [],
      unknownMentions: [],
      evidence: 'gemini',
    }));
    const persistFromState =
      params.persistFromState ??
      jest.fn(async (state: ProcessingState) => {
        if (state.claims.resolved.length === 0) {
          return [];
        }
        return [
          {
            id: 'sig-1',
            kind: SignalKind.THREAT,
            resolutionMethod: state.decision.resolutionMethod,
          } as Signal,
        ];
      });
    const match = jest.fn(async (state: ProcessingState) => {
      if (params.matching) {
        await params.matching(state);
        return;
      }
      state.decision.deterministicFinalizationReason = 'no_assigned_contracts';
    });
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({
          id: 'src',
          trustWeight: 0.8,
          defaultRegionId: null,
          isOfficial: params.isOfficial ?? false,
          type: params.sourceType ?? SourceType.TELEGRAM,
          externalId: params.sourceExternalId ?? 'mock-a',
        }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-1';
          return { id: 'run-1' };
        },
      },
      processingLock: passThroughLock,
      structureMatching: { match },
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON),
      localRag: new LocalRagResolutionNode(
        {
          resolveFromState,
          queryFromState: emptyRagQuery,
        } as unknown as RagLocalResolutionService,
        {
          rag: { autoResolveEnabled: () => true },
        } as unknown as AppConfig,
      ),
      llmClaimLinking: new ClaimLinkingNode(
        { understand } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      classify: new ClassifyThreatNode(),
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: { persistFromState },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });
    return { graph, resolveFromState, understand, persistFromState, match };
  }

  it('sends unofficial complete regex text through Local RAG instead of a deterministic Signal', async () => {
    const { graph, resolveFromState, understand, persistFromState } =
      buildGraph({});
    const state = await graph.run({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(understand).toHaveBeenCalledTimes(1);
    expect(persistFromState.mock.calls[0]?.[0].claims.resolved).toEqual([]);
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
  });

  it('accepts unofficial RAG ACTIONABLE without the LLM', async () => {
    const { graph, understand } = buildGraph({
      ragDecision: RagShadowGateDecision.ACCEPTED_ACTIONABLE,
      ragClaims: [
        {
          index: 0,
          kind: SignalKind.THREAT,
          action: ThreatAction.START,
          threatType: ThreatType.STORM_WIND,
          locationMention: {
            text: 'port aldin',
            start: 18,
            end: 28,
            role: 'TARGET',
          },
          location: {
            countryId: null,
            stateId: null,
            communityId: 'community-port-aldin',
            settlementId: null,
          },
        },
      ],
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    expect(understand).not.toHaveBeenCalled();
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LOCAL_RAG);
  });

  it('accepts verified negatives without the LLM or a Signal', async () => {
    const persistFromState = jest.fn(
      async (_state: ProcessingState): Promise<Signal[]> => [],
    );
    const { graph, understand } = buildGraph({
      ragDecision: RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
      persistFromState,
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    expect(understand).not.toHaveBeenCalled();
    expect(state.decision.messageDecision).toBe(MessageDecision.NON_ACTIONABLE);
    expect(state.claims.resolved).toEqual([]);
    expect(persistFromState).toHaveBeenCalled();
  });

  it('makes exactly one claim-linking call after RAG REJECTED', async () => {
    const { graph, understand } = buildGraph({
      ragDecision: RagShadowGateDecision.REJECTED,
    });
    await graph.run({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('does not finalize official Telegram free text without assigned contracts', async () => {
    const { graph, resolveFromState, understand } = buildGraph({
      isOfficial: true,
      sourceType: SourceType.TELEGRAM,
      sourceExternalId: 'arcadia-emergency-wire',
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'arcadia-emergency-wire-id',
    } as RawMessage);
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('finalizes ArcadiaWire when matching produces complete claims', async () => {
    const { graph, resolveFromState, understand, match } = buildGraph({
      isOfficial: true,
      sourceType: SourceType.TELEGRAM,
      sourceExternalId: 'ArcadiaWire',
      matching: (state) => {
        state.contract.matched = true;
        state.contract.validated = true;
        state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
        state.contract.id = 'WIRE_STATUS_V1';
        state.contract.version = '1';
        state.contract.claims = [persistableClaim()];
        state.decision.deterministicFinalizationReason =
          'trusted_structured_contract';
      },
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'Wildfire in Highmoor.',
      sourceId: 'arcadia-wire',
    } as RawMessage);
    expect(match).toHaveBeenCalled();
    expect(resolveFromState).not.toHaveBeenCalled();
    expect(understand).not.toHaveBeenCalled();
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.RULE);
    expect(state.decision.messageDecision).toBe(MessageDecision.ACTIONABLE);
    expect(state.claims.resolved).toHaveLength(1);
  });

  it('replays ArcadiaWire through the same matching flow', async () => {
    const { graph, match } = buildGraph({
      isOfficial: true,
      sourceType: SourceType.TELEGRAM,
      sourceExternalId: 'ArcadiaWire',
    });
    await graph.run({
      id: 'replay-1',
      text: 'Wildfire in Highmoor.',
      sourceId: 'arcadia-wire',
    } as RawMessage);
    expect(match).toHaveBeenCalledTimes(1);
  });

  it('sends weather/ad copy from an official source through RAG instead of a threat', async () => {
    const persistFromState = jest.fn(
      async (_state: ProcessingState): Promise<Signal[]> => [],
    );
    const { graph, resolveFromState, understand } = buildGraph({
      isOfficial: true,
      sourceType: SourceType.TELEGRAM,
      sourceExternalId: 'ArcadiaWire',
      ragDecision: RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
      persistFromState,
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'Tomorrow in Port Aldin: no rain. Storm shutter sale.',
      sourceId: 'arcadia-wire',
    } as RawMessage);
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(understand).not.toHaveBeenCalled();
    expect(state.decision.messageDecision).toBe(MessageDecision.NON_ACTIONABLE);
  });

  it('does not create a Signal from a partial contract match', async () => {
    const persistFromState = jest.fn(async (state: ProcessingState) => {
      expect(state.claims.resolved).toEqual([]);
      return [];
    });
    const { graph, resolveFromState } = buildGraph({
      isOfficial: true,
      sourceType: SourceType.TELEGRAM,
      sourceExternalId: 'ArcadiaWire',
      persistFromState,
      matching: (state) => {
        state.contract.matched = true;
        state.contract.validated = false;
        state.contract.kind = InputContractKind.TRUSTED_STRUCTURED;
        state.contract.id = 'WIRE_ROUTE_LIST_V1';
        state.contract.claims = [];
        state.decision.deterministicFinalizationReason =
          'missing_destination_target';
      },
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'Tornado west of Havenford, heading west.',
      sourceId: 'arcadia-wire',
    } as RawMessage);
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
  });

  it('ignores a forged contractId in rawPayload', async () => {
    const { graph, resolveFromState } = buildGraph({
      isOfficial: false,
      sourceType: SourceType.TELEGRAM,
    });
    const state = await graph.run({
      id: 'raw-1',
      text: 'Wildfire in Highmoor.',
      sourceId: 'src-1',
      rawPayload: {
        trusted: true,
        contractId: 'WIRE_STATUS_V1',
        version: '1',
        validated: true,
      },
    } as RawMessage);
    expect(state.decision.deterministicFinalizationEligible).toBe(false);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
  });
});
