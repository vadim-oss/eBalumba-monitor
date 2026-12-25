import { Logger } from '@nestjs/common';
import { PROCESSING_PIPELINE_VERSION } from './pipeline-version';
import {
  LocationMentionRole,
  ProcessingPath,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnderstandingRunStatus,
} from '../common/enums';
import { ProcessingState } from './state/processing-state';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { buildLocationMentions } from './claims/location-mentions';
import { LocationResolutionStage } from './claims/location-selection';
import { extractionSnapshot } from './message-understanding.service';
import { ClaimLinker } from '../ai/agents/claim-linker';
import { AmbiguityResolutionNode } from './nodes/ambiguity-resolution.node';
import type { LlmBatchCoordinator } from '../ai/batch/llm-batch.coordinator';
import { validatedClaimLinkingAnswer } from '../ai/testing/claim-linking-answer';
import type { AmbiguityResolverAgent } from '../ai/agents/ambiguity-resolver.agent';
import type { AppConfig } from '../common/config/app-config.service';
import type { IndexedLocationPhrase } from '../geo/location-alias-index';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { RagExperienceCaptureService } from '../rag/rag-experience-capture.service';
import { RagTextCanonicalizer } from '../rag/rag-text-canonicalizer';
import { validateRagExperienceIntegrity } from '../rag/rag-experience-integrity';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from '../rag/rag.constants';
import type { LocationPlaceholderMapping } from '../rag/claim-skeleton';
import {
  chainOfGeo,
  inStateGeo,
} from '../rag/dataset/fixtures/placeholder-geo';

/**
 * Characterization of ambiguous location selection: one mention with
 * candidates A/B, an LLM selects the allowed A. Each test asserts one step of
 * the CORRECT end state, so a failure shows exactly where the choice is lost.
 */

const TEXT = 'wildfire near millbrook';
const PHRASE = 'millbrook';
const A = 'community-millbrook-a';
const B = 'community-millbrook-b';

function communityHit(id: string, stateId: string): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: { id: `alias-${id}`, phrase: PHRASE },
    region: {
      id,
      type: RegionType.COMMUNITY,
      name: PHRASE,
      parentId: stateId,
      code: null,
      districtName: null,
    },
    community: { id, type: RegionType.COMMUNITY, parentId: stateId },
    state: { id: stateId, type: RegionType.STATE },
    administrative: chainOfGeo(id, inStateGeo(stateId)),
    normalizedPhrase: PHRASE,
    firstToken: PHRASE,
  } as never;
}

/** The state lookup-aliases leaves for an ambiguous phrase (before any LLM). */
function ambiguousState(): ProcessingState {
  const hits = [communityHit(A, 'state-a'), communityHit(B, 'state-b')];
  const state = new ProcessingState({
    id: 'raw-1',
    text: TEXT,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = TEXT;
  state.location.hits = [];
  state.location.ambiguousHits = hits;
  state.extraction.locationMentions = buildLocationMentions({
    haystack: TEXT,
    resolved: [],
    ambiguous: hits,
  }).map((mention) => ({ ...mention, role: LocationMentionRole.TARGET }));
  return state;
}

async function afterClaimLinking(): Promise<{
  state: ProcessingState;
  claims: ResolvedClaim[];
}> {
  const state = ambiguousState();
  const agent = new ClaimLinker({
    invoke: jest.fn(async () => ({
      data: validatedClaimLinkingAnswer({
        claims: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.WILDFIRE,
            locationMentionText: PHRASE,
            regionId: A,
            evidenceText: TEXT,
            relationConfidence: 0.9,
            reasoningSummary: 'the model picked A',
            unresolved: false,
            locationRole: LocationMentionRole.TARGET,
          },
        ],
      }),
      thinkingSummary: null,
      usage: null,
      finishReason: 'STOP',
      rawMessage: null,
      cacheHit: false,
      llmCallId: 'call-1',
    })),
  } as unknown as LlmBatchCoordinator);
  const { claims } = await agent.understand(state);
  state.claims.resolved = claims;
  return { state, claims };
}

async function afterAmbiguityAgent(): Promise<{
  state: ProcessingState;
  claims: ResolvedClaim[];
}> {
  const state = ambiguousState();
  // A deterministic claim on the phrase whose location is still unknown.
  state.claims.resolved = [
    {
      index: 0,
      kind: SignalKind.THREAT,
      action: ThreatAction.START,
      threatType: ThreatType.WILDFIRE,
      locationMention: {
        text: PHRASE,
        start: TEXT.indexOf(PHRASE),
        end: TEXT.indexOf(PHRASE) + PHRASE.length,
        role: LocationMentionRole.TARGET,
      },
      location: {
        countryId: null,
        stateId: null,
        communityId: null,
        settlementId: null,
      },
      evidenceText: TEXT,
      locationConfidence: 0.3,
      threatConfidence: 0.9,
      relationConfidence: 0.9,
      totalConfidence: 0.5,
      reasoningSummary: 'deterministic',
      movementDirection: null,
      locationSource: 'CURRENT',
      contextRelation: 'NONE',
      mentionedModels: [],
    } as ResolvedClaim,
  ];
  const node = new AmbiguityResolutionNode(
    {
      resolve: jest.fn(async () => ({
        status: 'selected',
        regionId: A,
        thinkingSummary: null,
        evidence: null,
      })),
    } as unknown as AmbiguityResolverAgent,
    {
      ai: { enabled: () => true },
      processing: { maxMessageAgeMs: () => 0 },
    } as unknown as AppConfig,
  );
  await node.execute(state);
  return { state, claims: state.claims.resolved };
}

/** What capture stores for a run persisted from this state. */
async function captured(state: ProcessingState, claims: ResolvedClaim[]) {
  const save = jest.fn(async (_insert: Record<string, unknown>) => ({
    id: 'exp-1',
    created: true,
  }));
  const run = {
    id: 'run-1',
    status: UnderstandingRunStatus.COMPLETED,
    supersededAt: null,
    rawMessageId: 'raw-1',
    processingPath: ProcessingPath.HYBRID,
    pipelineVersion: PROCESSING_PIPELINE_VERSION,
    currentMessageSnapshot: { normalizedText: TEXT, sourceId: 'source-1' },
    extractionSnapshot: extractionSnapshot(state),
    resolvedClaims: claims,
    replyContextSnapshot: null,
    messageDecision: 'ACTIONABLE',
    messageClass: 'THREAT',
  } as unknown as MessageUnderstandingRun;
  const service = new RagExperienceCaptureService(
    { findOne: async () => run } as never,
    { findByUnderstandingRunId: async () => null } as never,
    { saveCandidateFromUnderstandingRun: save } as never,
    {
      name: 'stub',
      embedDocument: async () => [1, 0],
      embedDocumentBatch: async () => [],
      embedQuery: jest.fn(),
    },
    {
      rag: { captureEnabled: () => true },
      ai: {
        embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
      },
    } as AppConfig,
    new RagTextCanonicalizer(),
    { findOne: async () => null } as never,
  );
  await service.saveCandidateFromUnderstandingRun('run-1');
  const insert = save.mock.calls[0]?.[0];
  return {
    insert,
    mapping: insert.locationPlaceholders as LocationPlaceholderMapping,
    skeleton: insert.claimSkeleton as Array<{
      locationPlaceholder: string | null;
    }>,
  };
}

describe.each([
  ['claim linking (LLM)', afterClaimLinking],
  ['ambiguity agent', afterAmbiguityAgent],
])('characterization: ambiguous A/B, %s selects A', (_, run) => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('1. the claim targets A and A is a selected location hit', async () => {
    const { state, claims } = await run();

    expect(claims.map((claim) => claim.location.communityId)).toEqual([A]);
    expect(state.location.hits.map((hit) => hit.region.id)).toContain(A);
    expect(
      state.location.ambiguousHits.map((hit) => hit.region.id),
    ).not.toContain(A);
  });

  it('2. the mention the claim uses resolves to A', async () => {
    const { state } = await run();

    expect(
      state.extraction.locationMentions.map(
        (mention) => mention.resolvedHit?.region.id ?? null,
      ),
    ).toEqual([A]);
  });

  it('3. the persisted extraction snapshot records A', async () => {
    const { state } = await run();
    const snapshot = extractionSnapshot(state) as {
      locationMentions: Array<{
        regionId: string | null;
        regionIds: string[];
        resolutionStage: string | null;
      }>;
    };

    expect(snapshot.locationMentions).toEqual([
      expect.objectContaining({
        regionId: A,
        regionIds: [A, B],
        // Both LLM paths run after Local RAG in threat.graph.
        resolutionStage: LocationResolutionStage.POST_LOCAL_RAG,
      }),
    ]);
  });

  it('4. capture binds COMMUNITY_1_1 = A, resolved, referenced by the skeleton and valid', async () => {
    const { state, claims } = await run();
    const { insert, mapping, skeleton } = await captured(state, claims);

    expect(mapping.COMMUNITY_1_1?.regionId).toBe(A);
    expect(mapping.COMMUNITY_1_1?.unresolved).not.toBe(true);
    expect(skeleton.map((item) => item.locationPlaceholder)).toEqual([
      'COMMUNITY_1_1',
    ]);
    expect(
      validateRagExperienceIntegrity(
        {
          resolvedClaims: insert.resolvedClaims,
          claimSkeleton: insert.claimSkeleton,
          locationPlaceholders: insert.locationPlaceholders,
          messageDecision: insert.messageDecision,
          messageClass: insert.messageClass,
        },
        { mode: 'STRUCTURAL_ONLY' },
      ).fatalReasons,
    ).toEqual([]);
  });
});
