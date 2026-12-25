import { Logger } from '@nestjs/common';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  RagShadowGateDecision,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { ProcessingState } from './state/processing-state';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { buildLocationMentions } from './claims/location-mentions';
import {
  LocationResolutionStage,
  recordCurrentMentionSelection,
} from './claims/location-selection';
import { extractionSnapshot } from './message-understanding.service';
import { ClaimLinker } from '../ai/agents/claim-linker';
import type { LlmBatchCoordinator } from '../ai/batch/llm-batch.coordinator';
import { validatedClaimLinkingAnswer } from '../ai/testing/claim-linking-answer';
import type { IndexedLocationPhrase } from '../geo/location-alias-index';
import { RagLocalResolutionService } from '../rag/rag-local-resolution.service';
import { RagTextCanonicalizer } from '../rag/rag-text-canonicalizer';
import { evaluateLocalResolution } from '../rag/local-resolution-core';
import { ragGateConfigFrom } from '../rag/rag-gate-config';
import { localResolutionQueryFromDatasetRow } from '../rag/dataset/eval-query';
import { CURRENT_EXPECTED_VERSIONS } from '../rag/dataset/fixtures/integrity-rows';
import type { LocalResolutionQuery } from '../rag/local-resolution-core';
import {
  chainOfGeo,
  inStateGeo,
} from '../rag/dataset/fixtures/placeholder-geo';

const A = 'community-a';
const B = 'community-b';
const C = 'community-c';
const D = 'community-d';
const POST = LocationResolutionStage.POST_LOCAL_RAG;

function hit(id: string, phrase: string): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: { id: `alias-${id}`, phrase },
    region: {
      id,
      type: RegionType.COMMUNITY,
      name: phrase,
      parentId: `state-${id}`,
      code: null,
      districtName: null,
    },
    community: { id, type: RegionType.COMMUNITY, parentId: `state-${id}` },
    state: { id: `state-${id}`, type: RegionType.STATE },
    administrative: chainOfGeo(id, inStateGeo(`state-${id}`)),
    normalizedPhrase: phrase,
    firstToken: phrase,
  } as never;
}

/** Current message with ambiguous phrases; each phrase maps to its candidate ids. */
function stateWith(
  text: string,
  phrases: Record<string, string[]>,
): ProcessingState {
  const hits = Object.entries(phrases).flatMap(([phrase, ids]) =>
    ids.map((id) => hit(id, phrase)),
  );
  const state = new ProcessingState({
    id: 'raw-1',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = text;
  state.location.hits = [];
  state.location.ambiguousHits = hits;
  state.extraction.locationMentions = buildLocationMentions({
    haystack: text,
    resolved: [],
    ambiguous: hits,
  }).map((mention) => ({ ...mention, role: LocationMentionRole.TARGET }));
  return state;
}

function claimLinker(claims: Array<Record<string, unknown>>): ClaimLinker {
  return new ClaimLinker({
    invoke: jest.fn(async () => ({
      data: validatedClaimLinkingAnswer({ claims }),
      thinkingSummary: null,
      usage: null,
      finishReason: 'STOP',
      rawMessage: null,
      cacheHit: false,
      llmCallId: 'call-1',
    })),
  } as unknown as LlmBatchCoordinator);
}

function wildfireClaim(
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    evidenceText: 'wildfire',
    relationConfidence: 0.9,
    reasoningSummary: 't',
    unresolved: false,
    locationRole: LocationMentionRole.TARGET,
    ...overrides,
  };
}

const resolvedIds = (state: ProcessingState) =>
  state.extraction.locationMentions.map(
    (mention) => mention.resolvedHit?.region.id ?? null,
  );

describe('location selection: negative cases', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('ignores a region outside the allowlist', async () => {
    const state = stateWith('wildfire near millbrook', { millbrook: [A, B] });

    const { claims } = await claimLinker([
      wildfireClaim({
        regionId: 'community-elsewhere',
        locationMentionText: 'millbrook',
      }),
    ]).understand(state);

    expect(claims).toEqual([]);
    expect(resolvedIds(state)).toEqual([null]);
    expect(state.location.hits).toEqual([]);
  });

  it('records nothing without an unambiguous choice', async () => {
    const state = stateWith('wildfire near millbrook', { millbrook: [A, B] });

    await claimLinker([
      wildfireClaim({
        regionId: null,
        unresolved: true,
        locationMentionText: 'millbrook',
      }),
    ]).understand(state);

    expect(resolvedIds(state)).toEqual([null]);
    expect(extractionSnapshot(state)).toMatchObject({
      locationMentions: [{ regionId: null, resolutionStage: null }],
    });
  });

  it('resolves only the chosen one of two independent current mentions', async () => {
    const state = stateWith('wildfire near millbrook and riverton', {
      millbrook: [A, B],
      riverton: [C, D],
    });

    await claimLinker([
      wildfireClaim({ regionId: A, locationMentionText: 'millbrook' }),
    ]).understand(state);

    expect(resolvedIds(state)).toEqual([A, null]);
    expect(
      state.extraction.locationMentions[1]?.resolutionStage,
    ).toBeUndefined();
  });

  it('keeps the second mention unresolved so all-or-nothing still blocks', async () => {
    const state = stateWith('wildfire near millbrook and riverton', {
      millbrook: [A, B],
      riverton: [C, D],
    });
    await claimLinker([
      wildfireClaim({ regionId: A, locationMentionText: 'millbrook' }),
    ]).understand(state);
    const service = new RagLocalResolutionService(
      null as never,
      new RagTextCanonicalizer(),
      null as never,
      null as never,
      null as never,
    );

    const query = service.queryFromSnapshots({
      currentMessageSnapshot: {
        id: 'raw-1',
        text: state.normalization.text,
        normalizedText: state.normalization.text,
      },
      extractionSnapshot: extractionSnapshot(state),
      replyContextSnapshot: null,
    });
    const decided = evaluateLocalResolution({
      query,
      hits: [],
      gate: ragGateConfigFrom({
        similarityThreshold: 0.95,
        minVerifiedNeighbors: 3,
        minSkeletonAgreement: 1,
        topK: 5,
      }),
      expectedVersions: CURRENT_EXPECTED_VERSIONS,
    });

    expect(extractionSnapshot(state)).toMatchObject({
      locationMentions: [{ regionId: A }, { regionId: null }],
    });
    expect(decided.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(decided.reasons).toContain('UNRESOLVED_FRAGMENTS');
  });

  it('records a selection on the exact occurrence among two with the same text', () => {
    const state = stateWith('millbrook again millbrook', {
      millbrook: [A, B],
    });
    const second = state.extraction.locationMentions[1];

    const updated = recordCurrentMentionSelection(state, {
      start: second.start,
      end: second.end,
      regionId: A,
      stage: POST,
    });

    expect(updated?.start).toBe(second.start);
    expect(resolvedIds(state)).toEqual([null, A]);
  });

  it('never records a region that is not a candidate of the occurrence', () => {
    const state = stateWith('wildfire near millbrook', { millbrook: [A, B] });
    const [mention] = state.extraction.locationMentions;

    const updated = recordCurrentMentionSelection(state, {
      start: mention.start,
      end: mention.end,
      regionId: C,
      stage: POST,
    });

    expect(updated).toBeNull();
    expect(resolvedIds(state)).toEqual([null]);
  });

  it('never lets a REPLY claim resolve a current mention or become a current hit', async () => {
    const state = stateWith('wildfire near millbrook', { millbrook: [A, B] });
    const parentHit = hit(A, 'millbrook');
    state.reply.chain = [
      {
        rawMessageId: 'raw-parent',
        externalMessageId: 'ext-parent',
        text: 'tornado toward millbrook',
        publishedAt: new Date(0),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 15,
            end: 24,
            text: 'millbrook',
            normalizedPhrase: 'millbrook',
            resolvedHit: parentHit,
            candidates: [parentHit],
            role: LocationMentionRole.TARGET,
          },
        ],
      },
    ];

    const { claims } = await claimLinker([
      wildfireClaim({
        regionId: A,
        locationMentionText: 'millbrook',
        locationSource: ClaimLocationSource.REPLY,
        contextRelation: ClaimContextRelation.CONTINUATION,
        contextRawMessageId: 'raw-parent',
        replyDepth: 1,
      }),
    ]).understand(state);

    expect(claims.map((claim) => claim.locationSource)).toEqual([
      ClaimLocationSource.REPLY,
    ]);
    expect(resolvedIds(state)).toEqual([null]);
    expect(state.location.hits.map((item) => item.region.id)).not.toContain(A);
    expect(
      state.location.ambiguousHits.map((item) => item.region.id),
    ).toContain(A);
  });
});

describe('location selection: live / shadow / eval parity for a POST_LOCAL_RAG choice', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const TEXT = 'wildfire near millbrook';

  function placeholders(query: LocalResolutionQuery) {
    return Object.fromEntries(
      Object.entries(query.locationPlaceholders).map(([key, meta]) => [
        key,
        {
          regionId: meta.regionId,
          unresolved: meta.unresolved === true,
          candidates: (meta.candidateGroup ?? [])
            .map((item) => item.regionId)
            .sort(),
        },
      ]),
    );
  }

  it('shadow and eval see the ambiguity live Local RAG saw; capture sees the choice', async () => {
    const service = new RagLocalResolutionService(
      null as never,
      new RagTextCanonicalizer(),
      null as never,
      null as never,
      null as never,
    );
    // Live Local RAG runs before claim linking.
    const live = service.queryFromState(stateWith(TEXT, { millbrook: [A, B] }));
    const after = stateWith(TEXT, { millbrook: [A, B] });
    await claimLinker([
      wildfireClaim({ regionId: A, locationMentionText: 'millbrook' }),
    ]).understand(after);
    const persisted = extractionSnapshot(after);
    const before = JSON.stringify(persisted);
    const shadow = service.queryFromSnapshots({
      currentMessageSnapshot: { id: 'raw-1', text: TEXT, normalizedText: TEXT },
      extractionSnapshot: persisted,
      replyContextSnapshot: null,
    });
    const start = TEXT.indexOf('millbrook');
    const { query: offline } = localResolutionQueryFromDatasetRow(
      {
        id: 'row-1',
        sourceId: 'source-1',
        text: TEXT,
        normalizedText: TEXT,
        locationMentions: [
          {
            start,
            end: start + 'millbrook'.length,
            text: 'millbrook',
            resolvedRegionId: null,
            candidates: [
              { regionId: A, regionType: 'COMMUNITY' },
              { regionId: B, regionType: 'COMMUNITY' },
            ],
          },
        ],
        replyContextChain: [],
        locationAllowlists: {
          currentRegionIds: [A, B],
          replyItems: [],
          defaultRegionId: null,
        },
      },
      new RagTextCanonicalizer(),
    );

    for (const other of [shadow, offline]) {
      expect(placeholders(other)).toEqual(placeholders(live));
      expect(other.contextRepresentation).toBe(live.contextRepresentation);
      expect(other.unresolvedMentionCount).toBe(live.unresolvedMentionCount);
    }
    expect(placeholders(live)).toEqual({
      UNRESOLVED_1: { regionId: null, unresolved: true, candidates: [A, B] },
    });
    // The persisted snapshot keeps the final choice and is not mutated.
    expect(JSON.stringify(persisted)).toBe(before);
    expect(persisted).toMatchObject({
      locationMentions: [{ regionId: A, resolutionStage: POST }],
    });
  });

  it('keeps a PRE_LOCAL_RAG resolution resolved in the shadow view', () => {
    const service = new RagLocalResolutionService(
      null as never,
      new RagTextCanonicalizer(),
      null as never,
      null as never,
      null as never,
    );
    const state = stateWith(TEXT, { millbrook: [A, B] });
    const [mention] = state.extraction.locationMentions;
    recordCurrentMentionSelection(state, {
      start: mention.start,
      end: mention.end,
      regionId: A,
      stage: LocationResolutionStage.PRE_LOCAL_RAG,
    });

    const shadow = service.queryFromSnapshots({
      currentMessageSnapshot: { id: 'raw-1', text: TEXT, normalizedText: TEXT },
      extractionSnapshot: extractionSnapshot(state),
      replyContextSnapshot: null,
    });
    const withoutGeo = service.queryFromSnapshots({
      currentMessageSnapshot: { id: 'raw-1', text: TEXT, normalizedText: TEXT },
      // A resolved mention snapshot without resolutionStage or regionGeo.
      extractionSnapshot: {
        locationMentions: [
          {
            text: 'millbrook',
            start: mention.start,
            end: mention.end,
            regionId: A,
            regionIds: [A],
          },
        ],
      },
      replyContextSnapshot: null,
    });

    expect(shadow.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: A,
    });
    expect(shadow.locationPlaceholders.COMMUNITY_1_1?.unresolved).not.toBe(
      true,
    );
    expect(shadow.unresolvedMentionCount).toBe(0);
    // Without regionGeo the region stays selected, but it cannot be placed in
    // the hierarchy and is never rebuilt, so the placeholder is fail-closed
    // UNRESOLVED.
    expect(withoutGeo.locationPlaceholders.UNRESOLVED_1).toMatchObject({
      regionId: A,
      unresolved: true,
    });
    expect(withoutGeo.unresolvedMentionCount).toBe(0);
  });
});
