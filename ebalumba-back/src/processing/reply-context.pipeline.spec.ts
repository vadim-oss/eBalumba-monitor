import {
  AliasKind,
  SeedOrigin,
  ClaimContextRelation,
  ClaimLocationSource,
  ClaimRejectionReason,
  LocationMentionRole,
  RagShadowGateDecision,
  RegionType,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { LocationAlias } from '../geo/entities/location-alias.entity';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { LocationAliasIndexService } from '../geo/location-alias-index.service';
import { buildLocationAliasIndex } from '../geo/location-alias-index';
import { ProcessingState } from './state/processing-state';
import { LookupAliasesNode } from './nodes/lookup-aliases.node';
import { runNode } from './nodes/pipeline-node';
import { ResolveLocationNode } from './nodes/resolve-location.node';
import { DeterministicExtractionNode } from './nodes/deterministic-extraction.node';
import { LinkClaimsNode } from './nodes/link-claims.node';
import { ClaimLinkingNode } from './nodes/claim-linking.node';
import { ValidateNode } from './nodes/validate.node';
import { normalizeMessageText } from './nodes/normalize-message.node';
import { Signal } from '../threat/entities/signal.entity';
import { ClaimLinker } from '../ai/agents/claim-linker';
import type { LlmBatchCoordinator } from '../ai/batch/llm-batch.coordinator';
import { validatedClaimLinkingAnswer } from '../ai/testing/claim-linking-answer';
import { AppConfig } from '../common/config/app-config.service';
import { REPLY_CONTEXT_LLM_REASON } from './claims/reply-context-routing';
import type { ClaimLinkingInput } from '../ai/prompts/claim-linking.prompt';
import type { LinkedClaimItem } from '../ai/schemas/claim-linking.schema';
import { LocalRagResolutionNode } from './nodes/local-rag-resolution.node';
import type { RagLocalResolutionService } from '../rag/rag-local-resolution.service';
import { emptyRagQuery } from './testing/rag-local-resolution.fixture';
import { DETERMINISTIC_FINALIZE_ON } from './testing/processing-config.fixture';
import { signalServiceOver } from '../threat/testing/signal-service.fixture';

function region(overrides: Partial<Region>): Region {
  return {
    id: 'region',
    name: 'Name',
    type: RegionType.COMMUNITY,
    parentId: null,
    code: null,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function alias(overrides: Partial<LocationAlias>): LocationAlias {
  return {
    id: 'alias',
    phrase: 'port aldin',
    normalizedPhrase: 'port aldin',
    kind: AliasKind.SETTLEMENT,
    regionId: 'community',
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    confidence: 0.9,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

const southportState = region({
  id: 'state-southport',
  type: RegionType.STATE,
  name: 'Southport',
});
const portAldinCommunity = region({
  id: 'community-port-aldin',
  name: 'Port Aldin community',
  parentId: southportState.id,
  districtName: 'Port Aldin District',
});
const baysideCity = region({
  id: 'community-bayside',
  name: 'Bayside community',
  parentId: southportState.id,
  districtName: 'Port Aldin District',
});
const sandmereCity = region({
  id: 'community-sandmere',
  name: 'Sandmere community',
  parentId: southportState.id,
  districtName: 'Port Aldin District',
});

const PARENT_RAW_MESSAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const aliases: LocationAlias[] = [
  alias({
    id: 'alias-port-aldin',
    phrase: 'port aldin',
    normalizedPhrase: 'port aldin',
    regionId: portAldinCommunity.id,
  }),
  alias({
    id: 'alias-bayside',
    phrase: 'bayside',
    normalizedPhrase: 'bayside',
    regionId: baysideCity.id,
  }),
  alias({
    id: 'alias-sandmere',
    phrase: 'sandmere',
    normalizedPhrase: 'sandmere',
    regionId: sandmereCity.id,
  }),
];

const regions = [southportState, portAldinCommunity, baysideCity, sandmereCity];

function createIndexService(): LocationAliasIndexService {
  const snapshot = buildLocationAliasIndex(aliases, regions);
  return {
    getSnapshot: jest.fn(async () => snapshot),
    invalidate: jest.fn(),
  } as unknown as LocationAliasIndexService;
}

function coordinatorReturning(data: Record<string, unknown>): {
  coordinator: LlmBatchCoordinator;
  invoke: jest.Mock;
} {
  const invoke = jest.fn(async () => ({
    data: validatedClaimLinkingAnswer(data),
    thinkingSummary: null,
    usage: null,
    finishReason: 'STOP',
    rawMessage: null,
    cacheHit: false,
    llmCallId: 'call-1',
  }));
  return {
    coordinator: { invoke } as unknown as LlmBatchCoordinator,
    invoke,
  };
}

function linkedClaim(overrides: Partial<LinkedClaimItem>): LinkedClaimItem {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMentionText: null,
    regionId: portAldinCommunity.id,
    evidenceText: 'evidence',
    relationConfidence: 0.9,
    reasoningSummary: 'reply',
    unresolved: false,
    locationRole: LocationMentionRole.TARGET,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
    ...overrides,
  };
}

async function runReplyPipeline(params: {
  childText: string;
  parentText: string;
  ancestors?: Array<{
    text: string;
    rawMessageId: string;
    externalMessageId: string;
    depth: number;
  }>;
  llmData?: Record<string, unknown>;
  aiEnabled?: boolean;
  autoResolveEnabled?: boolean;
  ragDecision?: RagShadowGateDecision;
}): Promise<{
  state: ProcessingState;
  signals: Signal[];
  invoke: jest.Mock;
  ragResolve: jest.Mock;
}> {
  const index = createIndexService();
  const lookup = new LookupAliasesNode(index);
  const { coordinator, invoke } = coordinatorReturning(
    params.llmData ?? { claims: [] },
  );
  const state = new ProcessingState({
    id: 'raw-child',
    text: params.childText,
    sourceId: 'source-1',
    replyToExternalMessageId: 'ctx-001',
  } as RawMessage);
  const normalized = normalizeMessageText(params.childText);
  state.normalization.text = normalized.normalizedText;
  const ancestors = params.ancestors ?? [
    {
      text: params.parentText,
      rawMessageId: PARENT_RAW_MESSAGE_ID,
      externalMessageId: 'ctx-001',
      depth: 1,
    },
  ];
  state.reply.chain = await Promise.all(
    ancestors.map(async (ancestor) => ({
      rawMessageId: ancestor.rawMessageId,
      externalMessageId: ancestor.externalMessageId,
      text: ancestor.text,
      publishedAt: new Date('2026-09-15T10:00:00.000Z'),
      depth: ancestor.depth,
      relation: 'REPLY' as const,
      locationMentions: await lookup.lookupMentions({
        text: ancestor.text,
        sourceId: 'source-1',
        defaultRegionId: null,
      }),
    })),
  );

  await new DeterministicExtractionNode().execute(state);
  await lookup.execute(state);
  await new ResolveLocationNode(index).execute(state);
  await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);
  const ragResolve = jest.fn(async () => ({
    decision: params.ragDecision ?? RagShadowGateDecision.REJECTED,
    claims: [],
    reasons: ['test'],
    neighbors: [],
    skeletonConsensus: null,
    conflictingSkeletonMargin: null,
    corpusRevision: 1,
    evaluatorVersion: '1',
    gateConfigHash: 'hash',
    durationMs: 1,
    contextRepresentation: state.normalization.text,
  }));
  await runNode(
    new LocalRagResolutionNode(
      {
        resolveFromState: ragResolve,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: {
          autoResolveEnabled: () => params.autoResolveEnabled ?? true,
        },
      } as unknown as AppConfig,
    ),
    state,
  );
  await runNode(
    new ClaimLinkingNode(new ClaimLinker(coordinator), {
      ai: { enabled: () => params.aiEnabled ?? true },
      processing: { maxMessageAgeMs: () => 0 },
    } as unknown as AppConfig),
    state,
  );
  await new ValidateNode().execute(state);

  let nextId = 1;
  const signals = signalServiceOver({
    create: jest.fn((value: Partial<Signal>) => value),
    findOne: jest.fn(async () => null),
    save: jest.fn(async (value: Partial<Signal>) => ({
      id: `signal-${nextId++}`,
      ...value,
    })),
  });
  const saved = await signals.persistFromState(state);
  return { state, signals: saved, invoke, ragResolve };
}

describe('reply context pipeline', () => {
  it('creates a REROUTE signal for the new CURRENT TARGET', async () => {
    const { state, signals, invoke } = await runReplyPipeline({
      childText: 'Changed course toward Bayside',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.UPDATE,
            locationMentionText: 'bayside',
            regionId: baysideCity.id,
            evidenceText:
              'currentMessage changed course to Bayside; STORM_WIND recovered from replyContext',
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.REROUTE,
            replyDepth: 1,
            contextRawMessageId: PARENT_RAW_MESSAGE_ID,
          }),
        ],
      },
    });

    expect(state.claims.linkReason).toBe(REPLY_CONTEXT_LLM_REASON);
    expect(invoke).toHaveBeenCalledTimes(1);
    const firstCall = invoke.mock.calls.at(0) as
      [{ input: ClaimLinkingInput }] | undefined;
    const parentMentions =
      firstCall?.[0]?.input.replyContextChain?.flatMap(
        (item) => item.locationMentions,
      ) ?? [];
    expect(
      parentMentions.some((mention) =>
        mention.text.toLocaleLowerCase('en').includes('port aldin'),
      ),
    ).toBe(true);
    expect(
      parentMentions.some((mention) =>
        mention.candidates.some(
          (candidate) => candidate.regionId === portAldinCommunity.id,
        ),
      ),
    ).toBe(true);
    expect(state.claims.resolved).toHaveLength(1);
    expect(state.claims.resolved[0]?.threatType).toBe(ThreatType.STORM_WIND);
    expect(state.claims.resolved[0]?.action).toBe(ThreatAction.UPDATE);
    expect(state.claims.resolved[0]?.locationSource).toBe(
      ClaimLocationSource.CURRENT,
    );
    expect(state.claims.resolved[0]?.contextRelation).toBe(
      ClaimContextRelation.REROUTE,
    );
    expect(state.claims.resolved[0]?.location.communityId).toBe(baysideCity.id);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.communityIds).toEqual([baysideCity.id]);
    expect(signals[0]?.action).toBe(ThreatAction.UPDATE);
    expect(signals[0]?.locationSource).toBe(ClaimLocationSource.CURRENT);
    expect(signals[0]?.contextRelation).toBe(ClaimContextRelation.REROUTE);
  });

  it('rejects REROUTE without explicit reply provenance', async () => {
    const { state, signals } = await runReplyPipeline({
      childText: 'Changed course toward Bayside',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.UPDATE,
            locationMentionText: 'bayside',
            regionId: baysideCity.id,
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.REROUTE,
          }),
        ],
      },
    });
    expect(signals).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
        contextRelation: ClaimContextRelation.REROUTE,
      }),
    ]);
  });

  it('inherits TARGET and threatType for "another one, same place"', async () => {
    const { state, signals } = await runReplyPipeline({
      childText: 'Another one, same place',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.START,
            locationMentionText: 'port aldin',
            regionId: portAldinCommunity.id,
            evidenceText:
              'currentMessage reports the storm again over the same place; TARGET Port Aldin and STORM_WIND recovered from replyContext',
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
            replyDepth: 1,
            contextRawMessageId: PARENT_RAW_MESSAGE_ID,
          }),
        ],
      },
    });

    expect(state.claims.resolved[0]?.threatType).toBe(ThreatType.STORM_WIND);
    expect(state.claims.resolved[0]?.action).toBe(ThreatAction.START);
    expect(state.claims.resolved[0]?.locationSource).toBe(
      ClaimLocationSource.REPLY,
    );
    expect(state.claims.resolved[0]?.contextRelation).toBe(
      ClaimContextRelation.ADDITIONAL_THREAT,
    );
    expect(state.claims.resolved[0]?.location.communityId).toBe(
      portAldinCommunity.id,
    );
    expect(state.claims.resolved[0]?.evidenceText).toMatch(/replyContext/i);
    expect(state.claims.resolved[0]?.replyDepth).toBe(1);
    expect(state.claims.resolved[0]?.contextRawMessageId).toBe(
      PARENT_RAW_MESSAGE_ID,
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]?.communityIds).toEqual([portAldinCommunity.id]);
    expect(signals[0]?.locationSource).toBe(ClaimLocationSource.REPLY);
    expect(signals[0]?.contextRelation).toBe(
      ClaimContextRelation.ADDITIONAL_THREAT,
    );
  });

  it('does not create a Signal for an advertising or irrelevant child', async () => {
    const { state, signals, invoke } = await runReplyPipeline({
      childText: 'Delivery 50% off, send us a DM',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            evidenceText: 'copied parent threat',
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.NONE,
          }),
        ],
      },
    });

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(state.claims.resolved).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.INVALID_SCHEMA,
        locationSource: ClaimLocationSource.REPLY,
        contextRelation: ClaimContextRelation.NONE,
      }),
    ]);
    expect(signals).toEqual([]);
  });

  it('does not finalize a self-contained reply with regex linking', async () => {
    const { state, signals, invoke, ragResolve } = await runReplyPipeline({
      childText: 'High winds toward Bayside',
      parentText: 'High winds toward Port Aldin',
      ragDecision: RagShadowGateDecision.REJECTED,
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.UPDATE,
            locationMentionText: 'bayside',
            regionId: baysideCity.id,
            evidenceText:
              'currentMessage names Bayside; STORM_WIND recovered from replyContextChain',
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.REROUTE,
            replyDepth: 1,
            contextRawMessageId: PARENT_RAW_MESSAGE_ID,
          }),
        ],
      },
    });

    expect(state.claims.hints.length).toBeGreaterThan(0);
    expect(state.claims.linkReason).toBe(REPLY_CONTEXT_LLM_REASON);
    expect(ragResolve).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LLM);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.contextRelation).toBe(ClaimContextRelation.REROUTE);
    expect(signals[0]?.communityIds).toEqual([baysideCity.id]);
    expect(signals[0]?.contextRawMessageId).toBe(PARENT_RAW_MESSAGE_ID);
  });

  it('uses the LLM when RAG_AUTO_RESOLVE_ENABLED is false', async () => {
    const { invoke, ragResolve, state } = await runReplyPipeline({
      childText: 'High winds toward Bayside',
      parentText: 'High winds toward Port Aldin',
      autoResolveEnabled: false,
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.UPDATE,
            locationMentionText: 'bayside',
            regionId: baysideCity.id,
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.REROUTE,
            replyDepth: 1,
            contextRawMessageId: PARENT_RAW_MESSAGE_ID,
          }),
        ],
      },
    });
    expect(ragResolve).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LLM);
  });

  it('accepts a reply regionId only when locationSource is REPLY', async () => {
    const { state, signals } = await runReplyPipeline({
      childText: 'Another one, same place',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            regionId: portAldinCommunity.id,
            locationMentionText: 'port aldin',
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
          }),
        ],
      },
    });
    expect(signals).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        index: 0,
        rejectionReason: ClaimRejectionReason.SOURCE_MISMATCH,
        regionId: portAldinCommunity.id,
        locationSource: ClaimLocationSource.CURRENT,
        contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
      }),
    ]);
  });

  it('rejects a UUID outside the current, reply, and default allowlists', async () => {
    const { state, signals } = await runReplyPipeline({
      childText: 'Changed course toward Bayside',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            regionId: '00000000-0000-0000-0000-000000000000',
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.REROUTE,
            replyDepth: 1,
            contextRawMessageId: PARENT_RAW_MESSAGE_ID,
          }),
        ],
      },
    });
    expect(signals).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        index: 0,
        rejectionReason: ClaimRejectionReason.OUTSIDE_ALLOWLIST,
        regionId: '00000000-0000-0000-0000-000000000000',
        locationSource: ClaimLocationSource.REPLY,
        contextRelation: ClaimContextRelation.REROUTE,
      }),
    ]);
  });

  it('rejects a REPLY claim that omits contextRawMessageId', async () => {
    const { state, signals } = await runReplyPipeline({
      childText: 'Another one, same place',
      parentText: 'High winds toward Port Aldin',
      llmData: {
        claims: [
          linkedClaim({
            locationMentionText: 'port aldin',
            regionId: portAldinCommunity.id,
            locationSource: ClaimLocationSource.REPLY,
            contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
            replyDepth: 1,
          }),
        ],
      },
    });
    expect(signals).toEqual([]);
    expect(state.claims.rejected).toEqual([
      expect.objectContaining({
        rejectionReason: ClaimRejectionReason.SOURCE_MISMATCH,
        locationSource: ClaimLocationSource.REPLY,
      }),
    ]);
  });

  it('keeps B as context for C when ancestor A is still missing', async () => {
    const { invoke } = await runReplyPipeline({
      childText: 'Now heading to Sandmere',
      parentText: 'Changed course toward Bayside',
      ancestors: [
        {
          text: 'Changed course toward Bayside',
          rawMessageId: 'raw-b',
          externalMessageId: 'ctx-b',
          depth: 1,
        },
      ],
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.UPDATE,
            locationMentionText: 'sandmere',
            regionId: sandmereCity.id,
            evidenceText:
              'currentMessage retargets to Sandmere; STORM_WIND recovered from replyContextChain',
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.REROUTE,
            replyDepth: 1,
            contextRawMessageId: PARENT_RAW_MESSAGE_ID,
          }),
        ],
      },
    });
    const firstCall = invoke.mock.calls.at(0) as
      [{ input: ClaimLinkingInput }] | undefined;
    expect(
      firstCall?.[0]?.input.replyContextChain.map((item) => item.text),
    ).toEqual(['Changed course toward Bayside']);
  });

  it('uses A and B as context for C without creating claims for older targets', async () => {
    const { state, signals, invoke } = await runReplyPipeline({
      childText: 'Now heading to Sandmere',
      parentText: 'Changed course toward Bayside',
      ancestors: [
        {
          text: 'Changed course toward Bayside',
          rawMessageId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          externalMessageId: 'ctx-b',
          depth: 1,
        },
        {
          text: 'High winds toward Port Aldin',
          rawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          externalMessageId: 'ctx-a',
          depth: 2,
        },
      ],
      llmData: {
        claims: [
          linkedClaim({
            action: ThreatAction.UPDATE,
            locationMentionText: 'sandmere',
            regionId: sandmereCity.id,
            evidenceText:
              'currentMessage retargets to Sandmere; STORM_WIND recovered from replyContextChain',
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.REROUTE,
            replyDepth: 1,
            contextRawMessageId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          }),
        ],
      },
    });

    expect(invoke).toHaveBeenCalledTimes(1);
    const firstCall = invoke.mock.calls.at(0) as
      [{ input: ClaimLinkingInput }] | undefined;
    const input = firstCall?.[0]?.input;
    expect(input).toBeDefined();
    expect(input?.replyContextChain.map((item) => item.depth)).toEqual([2, 1]);
    expect(input?.replyContextChain.map((item) => item.text)).toEqual([
      'High winds toward Port Aldin',
      'Changed course toward Bayside',
    ]);
    expect(state.claims.resolved).toHaveLength(1);
    expect(state.claims.resolved[0]?.threatType).toBe(ThreatType.STORM_WIND);
    expect(state.claims.resolved[0]?.action).toBe(ThreatAction.UPDATE);
    expect(state.claims.resolved[0]?.contextRelation).toBe(
      ClaimContextRelation.REROUTE,
    );
    expect(state.claims.resolved[0]?.location.communityId).toBe(
      sandmereCity.id,
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]?.communityIds).toEqual([sandmereCity.id]);
  });

  it('does not copy a parent TARGET when the LLM classifies the child independently', async () => {
    const { state, signals, invoke } = await runReplyPipeline({
      childText: 'High winds toward Port Aldin',
      parentText: 'Flooding toward Bayside',
      llmData: {
        claims: [
          linkedClaim({
            locationMentionText: 'port aldin',
            regionId: portAldinCommunity.id,
            locationSource: ClaimLocationSource.CURRENT,
            contextRelation: ClaimContextRelation.NONE,
          }),
        ],
      },
    });

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(state.claims.resolved[0]?.location.communityId).toBe(
      portAldinCommunity.id,
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]?.communityIds).toEqual([portAldinCommunity.id]);
    expect(signals[0]?.contextRelation).toBe(ClaimContextRelation.NONE);
  });
});
