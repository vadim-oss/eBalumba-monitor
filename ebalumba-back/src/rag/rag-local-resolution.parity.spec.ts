import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  RegionType,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../processing/state/processing-state';
import { ValidateNode } from '../processing/nodes/validate.node';
import { RagLocalResolutionService } from './rag-local-resolution.service';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import type { AppConfig } from '../common/config/app-config.service';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { ClaimSkeletonItem } from './claim-skeleton';
import { occurrencesOf } from './claim-skeleton';
import { evaluateLocalResolution } from './local-resolution-core';
import { ragGateConfigFrom } from './rag-gate-config';
import { localResolutionQueryFromDatasetRow } from './dataset/eval-query';
import {
  CURRENT_EXPECTED_VERSIONS,
  currentHitVersions,
} from './dataset/fixtures/integrity-rows';
import {
  chainOfGeo,
  inStateGeo,
  regionGeoRecord,
} from './dataset/fixtures/placeholder-geo';
import { mentionRegionGeo } from '../processing/claims/mention-region-geo';
import { signalServiceOver } from '../threat/testing/signal-service.fixture';

const PARENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DONOR_PARENT_ID = '11111111-1111-4111-8111-111111111111';
const BAYSIDE = 'community-bayside';
const PORT_ALDIN = 'community-port-aldin';
/** Bayside and Port Aldin share one state group: COMMUNITY_1_1, COMMUNITY_1_2. */
const QUERY_STATE = 'state-southport';
const QUERY_GEO = inStateGeo(QUERY_STATE);

/** Proven chain a live alias-index hit carries for a query community. */
function queryChain(regionId: string) {
  return chainOfGeo(regionId, QUERY_GEO);
}

/** Hierarchical metadata of a donor community in its own single state group. */
function donorMeta(typeOrdinal: number) {
  return {
    regionType: RegionType.COMMUNITY,
    stateGroup: 1,
    typeOrdinal,
    stateAncestorId: 'donor-state',
    ancestors: [
      { id: 'donor-country', type: RegionType.COUNTRY },
      { id: 'donor-state', type: RegionType.STATE },
    ],
    ancestorIds: ['donor-country', 'donor-state'],
  };
}
const DONOR_CURRENT = 'community-donor-current';
const DONOR_PARENT = 'community-donor-parent';
const CURRENT_TEXT = 'Changed course toward Bayside';
const PARENT_TEXT = 'Storm cell heading to Port Aldin';
const DONOR_EVIDENCE = 'DONOR_LEAK storm cell heading to Northgate offset-99';

function mentionSpan(text: string, fragment: string) {
  const start = text.indexOf(fragment);
  return { start, end: start + fragment.length, text: fragment };
}

function twoClaimHit(id: string, score: number): VerifiedExperienceHit {
  const currentMention = {
    text: 'COMMUNITY_1_1',
    start: 99,
    end: 104,
    role: LocationMentionRole.TARGET,
  };
  const parentMention = {
    text: 'COMMUNITY_1_2',
    start: 88,
    end: 93,
    role: LocationMentionRole.TARGET,
  };
  const reroute: ResolvedClaim = {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.UPDATE,
    threatType: ThreatType.STORM_WIND,
    locationMention: currentMention,
    location: {
      countryId: null,
      stateId: null,
      communityId: DONOR_CURRENT,
      settlementId: null,
    },
    evidenceText: DONOR_EVIDENCE,
    locationConfidence: 0.11,
    threatConfidence: 0.12,
    relationConfidence: 0.13,
    totalConfidence: 0.14,
    reasoningSummary: 'donor copied summary',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.REROUTE,
    contextRawMessageId: DONOR_PARENT_ID,
    replyDepth: 1,
    mentionedModels: ['Storm-donor'],
  };
  const continuation: ResolvedClaim = {
    index: 1,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: parentMention,
    location: {
      countryId: null,
      stateId: null,
      communityId: DONOR_PARENT,
      settlementId: null,
    },
    evidenceText: DONOR_EVIDENCE,
    locationConfidence: 0.11,
    threatConfidence: 0.12,
    relationConfidence: 0.13,
    totalConfidence: 0.14,
    reasoningSummary: 'donor copied summary',
    movementDirection: null,
    locationSource: ClaimLocationSource.REPLY,
    contextRelation: ClaimContextRelation.CONTINUATION,
    contextRawMessageId: DONOR_PARENT_ID,
    replyDepth: 1,
    mentionedModels: ['Storm-donor'],
  };
  const skeleton: ClaimSkeletonItem[] = [
    {
      kind: SignalKind.THREAT,
      action: ThreatAction.UPDATE,
      threatType: ThreatType.STORM_WIND,
      role: LocationMentionRole.TARGET,
      scopeType: ThreatScope.COMMUNITY,
      movementDirection: null,
      infoHorizon: null,
      locationSource: ClaimLocationSource.CURRENT,
      contextRelation: ClaimContextRelation.REROUTE,
      locationPlaceholder: 'COMMUNITY_1_1',
      contextRawMessageId: DONOR_PARENT_ID,
      replyDepth: 1,
    },
    {
      kind: SignalKind.THREAT,
      action: ThreatAction.START,
      threatType: ThreatType.STORM_WIND,
      role: LocationMentionRole.TARGET,
      scopeType: ThreatScope.COMMUNITY,
      movementDirection: null,
      infoHorizon: null,
      locationSource: ClaimLocationSource.REPLY,
      contextRelation: ClaimContextRelation.CONTINUATION,
      locationPlaceholder: 'COMMUNITY_1_2',
      contextRawMessageId: DONOR_PARENT_ID,
      replyDepth: 1,
    },
  ];
  return {
    experienceId: id,
    score,
    claimSkeleton: skeleton,
    locationPlaceholders: {
      COMMUNITY_1_1: {
        regionId: DONOR_CURRENT,
        provenance: ClaimLocationSource.CURRENT,
        mentionText: 'COMMUNITY_1_1',
        start: 99,
        end: 104,
        ...donorMeta(1),
      },
      COMMUNITY_1_2: {
        ...donorMeta(2),
        regionId: DONOR_PARENT,
        provenance: ClaimLocationSource.REPLY,
        mentionText: 'COMMUNITY_1_2',
        start: 88,
        end: 93,
        rawMessageId: DONOR_PARENT_ID,
        replyRawMessageId: DONOR_PARENT_ID,
        replyDepth: 1,
      },
    },
    resolvedClaims: [reroute, continuation],
    processingPath: 'DETERMINISTIC',
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: 'src',
      qualityStatus: 'VERIFIED',
    },
  };
}

function makeService(hits: VerifiedExperienceHit[]) {
  const embedQuery = jest.fn(async (text: string) => {
    expect(text.length).toBeGreaterThan(0);
    return [1, 0];
  });
  const embeddings: EmbeddingProvider = {
    name: 'local-transformers',
    embedQuery,
    embedDocument: async () => [1, 0],
    embedDocumentBatch: async () => [],
  };
  const service = new RagLocalResolutionService(
    { searchVerifiedExperience: jest.fn(async () => hits) } as never,
    new RagTextCanonicalizer(),
    { currentRevision: async () => 7 } as never,
    embeddings,
    {
      rag: {
        vectorAutoResolveThreshold: () => 0.95,
        vectorAutoIgnoreThreshold: () => 0.98,
        minVerifiedNeighbors: () => 3,
        autoIgnoreMinVerifiedNeighbors: () => 3,
        minSkeletonAgreement: () => 1,
        autoIgnoreMinClassAgreement: () => 1,
        topK: () => 5,
        retrievalMode: () => 'vector' as const,
      },
      ai: {
        embeddingModel: () => 'Xenova/multilingual-e5-small',
        embeddingDimensions: () => 384,
      },
    } as AppConfig,
  );
  return { service, embedQuery };
}

function liveState(text = CURRENT_TEXT): ProcessingState {
  const bayside = mentionSpan(text, 'Bayside');
  const portAldin = mentionSpan(PARENT_TEXT, 'Port Aldin');
  const state = new ProcessingState({
    id: 'raw-child',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = text;
  state.message.sourceWeight = 0.5;
  state.message.defaultRegionId = null;
  state.extraction.locationMentions = [
    {
      start: bayside.start,
      end: bayside.end,
      text: 'Bayside',
      normalizedPhrase: 'bayside',
      resolvedHit: {
        region: { id: BAYSIDE, type: 'COMMUNITY' },
        administrative: queryChain(BAYSIDE),
      } as never,
      candidates: [
        {
          region: { id: BAYSIDE, type: 'COMMUNITY' },
          administrative: queryChain(BAYSIDE),
        } as never,
      ],
      role: LocationMentionRole.TARGET,
    },
  ];
  state.reply.chain = [
    {
      rawMessageId: PARENT_ID,
      externalMessageId: 'ctx-001',
      text: PARENT_TEXT,
      publishedAt: new Date('2026-09-15T10:00:00.000Z'),
      depth: 1,
      relation: 'REPLY',
      locationMentions: [
        {
          start: portAldin.start,
          end: portAldin.end,
          text: 'Port Aldin',
          normalizedPhrase: 'port aldin',
          resolvedHit: {
            region: { id: PORT_ALDIN, type: 'COMMUNITY' },
            administrative: queryChain(PORT_ALDIN),
          } as never,
          candidates: [
            {
              region: { id: PORT_ALDIN, type: 'COMMUNITY' },
              administrative: queryChain(PORT_ALDIN),
            } as never,
          ],
          role: LocationMentionRole.TARGET,
        },
      ],
    },
  ];
  return state;
}

function snapshotQuery(
  service: RagLocalResolutionService,
  state: ProcessingState,
) {
  return service.queryFromSnapshots({
    currentMessageSnapshot: {
      id: state.message.raw.id,
      text: state.message.raw.text,
      normalizedText: state.normalization.text,
      defaultRegionId: state.message.defaultRegionId,
      sourceWeight: state.message.sourceWeight,
    },
    extractionSnapshot: {
      locationMentions: state.extraction.locationMentions.map((mention) => ({
        text: mention.text,
        start: mention.start,
        end: mention.end,
        role: mention.role,
        regionId: mention.resolvedHit?.region.id ?? null,
        regionType: mention.resolvedHit?.region.type ?? null,
        regionIds: mention.candidates.map((hit) => hit.region.id),
        regionGeo: mentionRegionGeo([
          mention.resolvedHit,
          ...mention.candidates,
        ]),
      })),
      deterministicClaimHints: state.claims.hints,
    },
    replyContextSnapshot: {
      items: state.reply.chain.map((item) => ({
        rawMessageId: item.rawMessageId,
        depth: item.depth,
        text: item.text,
        locationMentions: item.locationMentions,
      })),
    },
  });
}

describe('RagLocalResolutionService live/shadow parity', () => {
  it('rebuilds the same accepted claims for a two-claim reply reroute', async () => {
    const hits = [
      twoClaimHit('a', 0.99),
      twoClaimHit('b', 0.98),
      twoClaimHit('c', 0.97),
    ];
    const { service, embedQuery } = makeService(hits);
    const state = liveState();
    const liveQuery = service.queryFromState(state);
    const shadowQuery = snapshotQuery(service, state);
    expect(liveQuery.contextRepresentation).toBe(
      shadowQuery.contextRepresentation,
    );
    const live = await service.resolve(liveQuery);
    const shadow = await service.resolve(shadowQuery);
    expect(live.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(shadow.decision).toBe(live.decision);
    expect(shadow.reasons).toEqual(live.reasons);
    expect(shadow.claims).toEqual(live.claims);
    expect(shadow.contextRepresentation).toBe(live.contextRepresentation);
    const reroute = live.claims[0];
    expect(reroute?.location.communityId).toBe(BAYSIDE);
    expect(reroute?.contextRawMessageId).toBe(PARENT_ID);
    expect(reroute?.replyDepth).toBe(1);
    expect(reroute?.locationMention.text).toBe('Bayside');
    expect(reroute?.locationMention.start).toBe(
      CURRENT_TEXT.indexOf('Bayside'),
    );
    expect(reroute?.locationMention.end).toBe(
      CURRENT_TEXT.indexOf('Bayside') + 'Bayside'.length,
    );
    expect(reroute?.evidenceText).toBe(CURRENT_TEXT);
    const serialized = JSON.stringify(live.claims);
    expect(serialized).not.toContain(DONOR_EVIDENCE);
    expect(serialized).not.toContain(DONOR_PARENT_ID);
    expect(serialized).not.toContain('COMMUNITY_1_1');
    expect(serialized).not.toContain('COMMUNITY_1_2');
    expect(serialized).not.toContain('donor copied');
    expect(serialized).not.toContain('Storm-donor');
    expect(serialized).not.toContain(DONOR_CURRENT);
    expect(reroute?.reasoningSummary).toMatch(/^LOCAL_RAG /);
    expect(embedQuery).toHaveBeenCalledTimes(2);

    const beforeValidate = live.claims.length;
    const accepted = state.clone();
    accepted.claims.resolved = live.claims;
    accepted.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    await new ValidateNode().execute(accepted);
    expect(accepted.claims.resolved).toHaveLength(beforeValidate);
  });

  it('never lets a donor that omits contextRawMessageId vote', async () => {
    const hit = twoClaimHit('a', 0.99);
    (hit.resolvedClaims as ResolvedClaim[])[0].contextRawMessageId = null;
    (hit.claimSkeleton as ClaimSkeletonItem[])[0].contextRawMessageId = null;
    const { service } = makeService([hit, hit, hit]);
    const result = await service.resolve(service.queryFromState(liveState()));
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.claims).toEqual([]);
    // The integrity filter removes the unbound REROUTE donor before consensus;
    // the resolver's own SOURCE_MISMATCH guard is covered by
    // local-experience-resolver.spec.ts.
    expect(result.integrity).toMatchObject({
      filtered: 1,
      reasonCounts: { REPLY_ANTECEDENT_UNBOUND: 1 },
    });
    expect(result.neighbors).toEqual([]);
    expect(result.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('rejects the whole result when one of several claims is NON_TARGET', async () => {
    const hit = twoClaimHit('a', 0.99);
    (hit.claimSkeleton as ClaimSkeletonItem[])[1].role =
      LocationMentionRole.VIA;
    (hit.resolvedClaims as ResolvedClaim[])[1].locationMention.role =
      LocationMentionRole.VIA;
    const { service } = makeService([hit, hit, hit]);
    const result = await service.resolve(service.queryFromState(liveState()));
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.claims).toEqual([]);
    expect(result.reasons).toContain('NON_PERSISTABLE_CLAIM');
  });

  it('does not persist donor evidenceText on Signal', async () => {
    const hits = [
      twoClaimHit('a', 0.99),
      twoClaimHit('b', 0.98),
      twoClaimHit('c', 0.97),
    ];
    const { service } = makeService(hits);
    const state = liveState();
    const resolved = await service.resolve(service.queryFromState(state));
    expect(resolved.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    state.claims.resolved = resolved.claims;
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    const rows: Array<{ evidenceText: string; reasoningSummary: string }> = [];
    const persist = signalServiceOver({
      findOne: async () => null,
      create: (value: never) => value,
      save: async (value: {
        evidenceText: string;
        reasoningSummary: string;
      }) => {
        rows.push(value);
        return { id: `sig-${rows.length}`, ...value };
      },
    });
    await persist.persistFromState(state);
    expect(rows.length).toBe(resolved.claims.length);
    expect(rows.every((row) => row.evidenceText === CURRENT_TEXT)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(DONOR_EVIDENCE);
  });

  it('keeps structural classification stable when current offsets change', async () => {
    const hits = [
      twoClaimHit('a', 0.99),
      twoClaimHit('b', 0.98),
      twoClaimHit('c', 0.97),
    ];
    const { service } = makeService(hits);
    const first = await service.resolve(service.queryFromState(liveState()));
    const padded = `xx ${CURRENT_TEXT}`;
    const second = await service.resolve(
      service.queryFromState(liveState(padded)),
    );
    expect(first.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(second.decision).toBe(first.decision);
    expect(second.claims.map((claim) => claim.kind)).toEqual(
      first.claims.map((claim) => claim.kind),
    );
    expect(second.claims.map((claim) => claim.action)).toEqual(
      first.claims.map((claim) => claim.action),
    );
    expect(second.claims.map((claim) => claim.contextRelation)).toEqual(
      first.claims.map((claim) => claim.contextRelation),
    );
    expect(second.claims[0]?.locationMention.start).not.toBe(
      first.claims[0]?.locationMention.start,
    );
    expect(second.claims[0]?.locationMention.text).toBe('Bayside');
    expect(second.claims[0]?.locationMention.start).toBe(
      padded.indexOf('Bayside'),
    );
  });

  it('canonicalizes the same placeholder occurrences from live state and snapshots', () => {
    const current = 'Still heading to Port Aldin';
    const parent = 'Storm cell heading to Port Aldin';
    const portAldinCurrent = mentionSpan(current, 'Port Aldin');
    const portAldinParent = mentionSpan(parent, 'Port Aldin');
    const state = new ProcessingState({
      id: 'raw-child',
      text: current,
      sourceId: 'source-1',
    } as RawMessage);
    state.normalization.text = current;
    state.extraction.locationMentions = [
      {
        start: portAldinCurrent.start,
        end: portAldinCurrent.end,
        text: 'Port Aldin',
        normalizedPhrase: 'port aldin',
        resolvedHit: {
          region: { id: PORT_ALDIN, type: 'COMMUNITY' },
          administrative: queryChain(PORT_ALDIN),
        } as never,
        candidates: [
          {
            region: { id: PORT_ALDIN, type: 'COMMUNITY' },
            administrative: queryChain(PORT_ALDIN),
          } as never,
        ],
        role: LocationMentionRole.TARGET,
      },
    ];
    state.reply.chain = [
      {
        rawMessageId: PARENT_ID,
        externalMessageId: 'ctx-001',
        text: parent,
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: portAldinParent.start,
            end: portAldinParent.end,
            text: 'Port Aldin',
            normalizedPhrase: 'port aldin',
            resolvedHit: {
              region: { id: PORT_ALDIN, type: 'COMMUNITY' },
              administrative: queryChain(PORT_ALDIN),
            } as never,
            candidates: [
              {
                region: { id: PORT_ALDIN, type: 'COMMUNITY' },
                administrative: queryChain(PORT_ALDIN),
              } as never,
            ],
            role: LocationMentionRole.TARGET,
          },
        ],
      },
    ];
    const { service } = makeService([]);
    const live = service.queryFromState(state);
    const shadow = snapshotQuery(service, state);
    expect(live.contextRepresentation).toBe(shadow.contextRepresentation);
    expect(occurrencesOf(live.locationPlaceholders.COMMUNITY_1_1)).toEqual(
      occurrencesOf(shadow.locationPlaceholders.COMMUNITY_1_1),
    );
    expect(occurrencesOf(live.locationPlaceholders.COMMUNITY_1_1)).toHaveLength(
      2,
    );
  });
});

/** The same message as liveState(), in the dataset row shape. */
function datasetRow(text = CURRENT_TEXT): Record<string, unknown> {
  const bayside = mentionSpan(text, 'Bayside');
  const portAldin = mentionSpan(PARENT_TEXT, 'Port Aldin');
  return {
    id: 'dataset-child',
    sourceId: 'source-1',
    text,
    normalizedText: text,
    locationMentions: [
      {
        ...bayside,
        resolvedRegionId: BAYSIDE,
        regionGeo: regionGeoRecord(BAYSIDE, QUERY_GEO),
        candidates: [{ regionId: BAYSIDE, regionType: 'COMMUNITY' }],
      },
    ],
    replyContextChain: [
      {
        rawMessageId: PARENT_ID,
        depth: 1,
        text: PARENT_TEXT,
        locationMentions: [
          {
            ...portAldin,
            resolvedRegionId: PORT_ALDIN,
            regionGeo: regionGeoRecord(PORT_ALDIN, QUERY_GEO),
            candidates: [{ regionId: PORT_ALDIN, regionType: 'COMMUNITY' }],
          },
        ],
      },
    ],
    locationAllowlists: {
      currentRegionIds: [BAYSIDE],
      replyItems: [
        { rawMessageId: PARENT_ID, depth: 1, regionIds: [PORT_ALDIN] },
      ],
      defaultRegionId: null,
    },
  };
}

const EVAL_GATE = ragGateConfigFrom({
  similarityThreshold: 0.95,
  minVerifiedNeighbors: 3,
  minSkeletonAgreement: 1,
  topK: 5,
  ignoreSimilarityThreshold: 0.98,
  ignoreMinVerifiedNeighbors: 3,
  ignoreMinClassAgreement: 1,
});

function negativeHit(
  id: string,
  score: number,
  sourceId: string,
  messageClass = 'SERVICE',
): VerifiedExperienceHit {
  return {
    experienceId: id,
    score,
    claimSkeleton: [],
    locationPlaceholders: {},
    resolvedClaims: [],
    processingPath: 'DETERMINISTIC',
    versions: currentHitVersions(),
    messageDecision: 'NON_ACTIONABLE',
    messageClass,
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId,
      qualityStatus: 'VERIFIED',
    },
  };
}

describe('Local RAG live / offline eval parity', () => {
  it('builds the same query from a dataset row as live resolution', () => {
    const { service } = makeService([]);
    const live = service.queryFromState(liveState());
    const { query } = localResolutionQueryFromDatasetRow(
      datasetRow(),
      new RagTextCanonicalizer(),
    );
    expect(query.contextRepresentation).toBe(live.contextRepresentation);
    expect(Object.keys(query.locationPlaceholders)).toEqual(
      Object.keys(live.locationPlaceholders),
    );
    expect([...query.allowlist.currentRegionIds]).toEqual([
      ...live.allowlist.currentRegionIds,
    ]);
    expect(
      query.allowlist.replyItems.map((item) => ({
        ...item,
        regionIds: [...item.regionIds],
      })),
    ).toEqual(
      live.allowlist.replyItems.map((item) => ({
        ...item,
        regionIds: [...item.regionIds],
      })),
    );
    expect(query.unresolvedMentionCount).toBe(live.unresolvedMentionCount);
    expect(query.locationMentionCount).toBe(live.locationMentionCount);
    expect(query.sourceEmojiScopeRequired).toBe(live.sourceEmojiScopeRequired);
  });

  it('gives the same actionable decision, claims and reasons live and offline', async () => {
    const hits = [
      twoClaimHit('a', 0.99),
      twoClaimHit('b', 0.98),
      twoClaimHit('c', 0.97),
      twoClaimHit('d', 0.9),
      twoClaimHit('e', 0.89),
    ];
    const { service } = makeService(hits);
    const live = await service.resolve(service.queryFromState(liveState()));
    const { query } = localResolutionQueryFromDatasetRow(
      datasetRow(),
      new RagTextCanonicalizer(),
    );
    const offline = evaluateLocalResolution({
      query,
      hits,
      gate: EVAL_GATE,
      expectedVersions: CURRENT_EXPECTED_VERSIONS,
    });
    expect(live.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(offline.decision).toBe(live.decision);
    expect(offline.reasons).toEqual(live.reasons);
    expect(offline.claims).toEqual(live.claims);
    expect(offline.messageClass).toBe(live.messageClass);
  });

  it('keeps Top-K valid neighbours from the candidate window: invalid Top-5, valid sixth', async () => {
    const corrupted = (id: string, score: number) => {
      const hit = twoClaimHit(id, score);
      // The resolved Bayside claim lost its placeholder binding.
      (hit.claimSkeleton as ClaimSkeletonItem[])[0].locationPlaceholder = null;
      return hit;
    };
    const hits = [
      corrupted('bad-1', 0.995),
      twoClaimHit('a', 0.99),
      corrupted('bad-2', 0.985),
      twoClaimHit('b', 0.98),
      corrupted('bad-3', 0.975),
      twoClaimHit('c', 0.97),
    ];
    const { service } = makeService(hits);
    const search = (
      service as unknown as {
        experiences: { searchVerifiedExperience: jest.Mock };
      }
    ).experiences.searchVerifiedExperience;
    const state = liveState();
    const live = await service.resolve(service.queryFromState(state));
    const shadow = await service.resolve(snapshotQuery(service, state));
    const { query } = localResolutionQueryFromDatasetRow(
      datasetRow(),
      new RagTextCanonicalizer(),
    );
    const offline = evaluateLocalResolution({
      query,
      hits,
      gate: EVAL_GATE,
      expectedVersions: CURRENT_EXPECTED_VERSIONS,
    });
    // Without the window only two valid neighbours would be left.
    const topFiveOnly = evaluateLocalResolution({
      query,
      hits: hits.slice(0, EVAL_GATE.topK),
      gate: EVAL_GATE,
      expectedVersions: CURRENT_EXPECTED_VERSIONS,
    });

    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ topK: EVAL_GATE.candidateLimit }),
    );
    expect(EVAL_GATE.candidateLimit).toBe(20);
    expect(live.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(live.neighbors.map((item) => item.experienceId)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(live.integrity).toEqual({
      checked: 6,
      filtered: 3,
      reasonCounts: { TARGET_PLACEHOLDER_MISSING: 3 },
      windowExhausted: false,
    });
    for (const other of [shadow, offline]) {
      expect(other.decision).toBe(live.decision);
      expect(other.reasons).toEqual(live.reasons);
      expect(other.claims).toEqual(live.claims);
      expect(other.neighbors).toEqual(live.neighbors);
      expect(other.integrity).toEqual(live.integrity);
    }
    expect(topFiveOnly.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(topFiveOnly.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('gives the same rejection reasons live and offline', async () => {
    const hits = [
      twoClaimHit('a', 0.99),
      twoClaimHit('b', 0.94),
      twoClaimHit('c', 0.93),
    ];
    const { service } = makeService(hits);
    const live = await service.resolve(service.queryFromState(liveState()));
    const { query } = localResolutionQueryFromDatasetRow(
      datasetRow(),
      new RagTextCanonicalizer(),
    );
    const offline = evaluateLocalResolution({
      query,
      hits,
      gate: EVAL_GATE,
      expectedVersions: CURRENT_EXPECTED_VERSIONS,
    });
    expect(live.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(offline.decision).toBe(live.decision);
    expect(offline.reasons).toEqual(live.reasons);
    expect(live.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('accepts the same VERIFIED negative live and offline', async () => {
    const hits = [
      negativeHit('n1', 0.995, 'src-1'),
      negativeHit('n2', 0.99, 'src-2'),
      negativeHit('n3', 0.985, 'src-3'),
    ];
    const { service } = makeService(hits);
    const live = await service.resolve(service.queryFromState(liveState()));
    const { query } = localResolutionQueryFromDatasetRow(
      datasetRow(),
      new RagTextCanonicalizer(),
    );
    const offline = evaluateLocalResolution({
      query,
      hits,
      gate: EVAL_GATE,
      expectedVersions: CURRENT_EXPECTED_VERSIONS,
    });
    expect(live.decision).toBe(RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE);
    expect(offline.decision).toBe(live.decision);
    expect(offline.messageClass).toBe('SERVICE');
    expect(offline.claims).toEqual([]);
  });
});

/** A message with no location at all, as live state and as a dataset row. */
function noLocationState(text: string): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-plain',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = text;
  state.message.sourceWeight = 0.5;
  state.message.defaultRegionId = null;
  state.extraction.locationMentions = [];
  state.reply.chain = [];
  return state;
}

function noLocationRow(text: string): Record<string, unknown> {
  return {
    id: 'dataset-plain',
    sourceId: 'source-1',
    text,
    normalizedText: text,
    locationMentions: [],
    replyContextChain: [],
    locationAllowlists: {
      currentRegionIds: [],
      replyItems: [],
      defaultRegionId: null,
    },
  };
}

/** A message whose only place is ambiguous (two candidates, none resolved). */
function unresolvedState(text: string): ProcessingState {
  const state = noLocationState(text);
  const span = mentionSpan(text, 'Coldwater');
  state.extraction.locationMentions = [
    {
      ...span,
      normalizedPhrase: 'coldwater',
      resolvedHit: null,
      candidates: [
        { region: { id: 'r-1', type: 'COMMUNITY' } } as never,
        { region: { id: 'r-2', type: 'COMMUNITY' } } as never,
      ],
      role: LocationMentionRole.TARGET,
    },
  ];
  return state;
}

function unresolvedRow(text: string): Record<string, unknown> {
  const span = mentionSpan(text, 'Coldwater');
  return {
    ...noLocationRow(text),
    locationMentions: [
      {
        ...span,
        resolvedRegionId: null,
        candidates: [
          { regionId: 'r-1', regionType: 'COMMUNITY' },
          { regionId: 'r-2', regionType: 'COMMUNITY' },
        ],
      },
    ],
    locationAllowlists: {
      currentRegionIds: ['r-1', 'r-2'],
      replyItems: [],
      defaultRegionId: null,
    },
  };
}

/** Live, shadow (snapshots) and offline eval on the same message and hits. */
async function threeWay(
  hits: VerifiedExperienceHit[],
  state: ProcessingState,
  row: Record<string, unknown>,
) {
  const { service } = makeService(hits);
  const live = await service.resolve(service.queryFromState(state));
  const shadow = await service.resolve(snapshotQuery(service, state));
  const { query } = localResolutionQueryFromDatasetRow(
    row,
    new RagTextCanonicalizer(),
  );
  const offline = evaluateLocalResolution({
    query,
    hits,
    gate: EVAL_GATE,
    expectedVersions: CURRENT_EXPECTED_VERSIONS,
  });
  for (const other of [shadow, offline]) {
    expect(other.integrity).toEqual(live.integrity);
    expect(other.decision).toBe(live.decision);
    expect(other.reasons).toEqual(live.reasons);
    expect(other.claims).toEqual(live.claims);
    expect(other.messageClass).toBe(live.messageClass);
    expect(other.skeletonConsensus).toEqual(live.skeletonConsensus);
    expect(other.conflictingSkeletonMargin).toBe(
      live.conflictingSkeletonMargin,
    );
  }
  return live;
}

const AD_TEXT = 'Subscribe to our channel, daily giveaway';

describe('negative auto-ignore without a location (branch-specific OOD)', () => {
  it.each(['ADVERTISEMENT', 'NEWS', 'SERVICE'])(
    'accepts a %s message with no location and three strict VERIFIED neighbours',
    async (messageClass) => {
      const result = await threeWay(
        [
          negativeHit('n1', 0.995, 'src-1', messageClass),
          negativeHit('n2', 0.99, 'src-2', messageClass),
          negativeHit('n3', 0.985, 'src-3', messageClass),
        ],
        noLocationState(AD_TEXT),
        noLocationRow(AD_TEXT),
      );
      expect(result.decision).toBe(
        RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
      );
      expect(result.messageClass).toBe(messageClass);
      expect(result.claims).toEqual([]);
    },
  );

  it('rejects when a close actionable neighbour is present', async () => {
    const result = await threeWay(
      [
        negativeHit('n1', 0.995, 'src-1', 'ADVERTISEMENT'),
        negativeHit('n2', 0.99, 'src-2', 'ADVERTISEMENT'),
        negativeHit('n3', 0.985, 'src-3', 'ADVERTISEMENT'),
        twoClaimHit('threat', 0.96),
      ],
      noLocationState(AD_TEXT),
      noLocationRow(AD_TEXT),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['CONFLICTING_ACTIONABLE']),
    );
  });

  it('rejects with only two negative neighbours', async () => {
    const result = await threeWay(
      [
        negativeHit('n1', 0.995, 'src-1', 'NEWS'),
        negativeHit('n2', 0.99, 'src-2', 'NEWS'),
      ],
      noLocationState(AD_TEXT),
      noLocationRow(AD_TEXT),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('rejects a NEWS / ADVERTISEMENT disagreement', async () => {
    const result = await threeWay(
      [
        negativeHit('n1', 0.995, 'src-1', 'NEWS'),
        negativeHit('n2', 0.99, 'src-2', 'NEWS'),
        negativeHit('n3', 0.985, 'src-3', 'ADVERTISEMENT'),
      ],
      noLocationState(AD_TEXT),
      noLocationRow(AD_TEXT),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('CLASS_DISAGREEMENT');
  });

  it('does not trust a NON_ACTIONABLE neighbour labelled THREAT', async () => {
    const result = await threeWay(
      [
        negativeHit('n1', 0.995, 'src-1', 'THREAT'),
        negativeHit('n2', 0.99, 'src-2', 'THREAT'),
        negativeHit('n3', 0.985, 'src-3', 'THREAT'),
      ],
      noLocationState(AD_TEXT),
      noLocationRow(AD_TEXT),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    // A NON_ACTIONABLE label with an actionable class is an invalid negative:
    // the integrity filter removes it before the non-actionable consensus.
    expect(result.integrity).toMatchObject({
      filtered: 3,
      reasonCounts: { INVALID_NEGATIVE_LABEL: 3 },
    });
    expect(result.messageDecision).toBeNull();
  });

  it('never auto-ignores a message with an unresolved location fragment', async () => {
    const text = 'Last one from Coldwater';
    const result = await threeWay(
      [
        negativeHit('n1', 0.995, 'src-1', 'SERVICE'),
        negativeHit('n2', 0.99, 'src-2', 'SERVICE'),
        negativeHit('n3', 0.985, 'src-3', 'SERVICE'),
      ],
      unresolvedState(text),
      unresolvedRow(text),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toEqual(['UNRESOLVED_FRAGMENTS']);
  });

  it('sends an actionable message without a target to fallback with no claims', async () => {
    const text = 'moving very low, be careful!';
    const result = await threeWay(
      [twoClaimHit('a', 0.99), twoClaimHit('b', 0.98), twoClaimHit('c', 0.97)],
      noLocationState(text),
      noLocationRow(text),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.claims).toEqual([]);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        'ACTIONABLE_TARGET_MISSING',
        'CONFLICTING_ACTIONABLE',
      ]),
    );
    expect(result.reasons).not.toContain('OOD');
  });
});

const DEFAULT_REGION = 'community-default';

/** A donor whose only claim is one kind of location source. */
function singleClaimHit(
  id: string,
  score: number,
  source: ClaimLocationSource,
): VerifiedExperienceHit {
  const base = twoClaimHit(id, score);
  const donorContinuation = (base.resolvedClaims as ResolvedClaim[])[1];
  const donorSkeleton = (base.claimSkeleton as ClaimSkeletonItem[])[1];
  const donorReplyPlaceholder = (
    base.locationPlaceholders as Record<string, Record<string, unknown>>
  ).COMMUNITY_1_2;
  if (source === ClaimLocationSource.REPLY) {
    return {
      ...base,
      claimSkeleton: [
        { ...donorSkeleton, locationPlaceholder: 'COMMUNITY_1_1' },
      ],
      locationPlaceholders: {
        COMMUNITY_1_1: { ...donorReplyPlaceholder, ...donorMeta(1) },
      },
      resolvedClaims: [{ ...donorContinuation, index: 0 }],
    };
  }
  if (source === ClaimLocationSource.CURRENT) {
    return {
      ...base,
      claimSkeleton: [
        {
          ...donorSkeleton,
          action: ThreatAction.START,
          locationSource: ClaimLocationSource.CURRENT,
          contextRelation: ClaimContextRelation.NONE,
          locationPlaceholder: 'COMMUNITY_1_1',
          contextRawMessageId: null,
          replyDepth: null,
        },
      ],
      locationPlaceholders: {
        COMMUNITY_1_1: {
          regionId: DONOR_CURRENT,
          provenance: ClaimLocationSource.CURRENT,
          mentionText: 'COMMUNITY_1_1',
          start: 10,
          end: 15,
          ...donorMeta(1),
        },
      },
      resolvedClaims: [
        {
          ...donorContinuation,
          index: 0,
          locationSource: ClaimLocationSource.CURRENT,
          contextRelation: ClaimContextRelation.NONE,
          contextRawMessageId: null,
          replyDepth: null,
          location: {
            countryId: null,
            stateId: null,
            communityId: DONOR_CURRENT,
            settlementId: null,
          },
        },
      ],
    };
  }
  return {
    ...base,
    claimSkeleton: [
      {
        ...donorSkeleton,
        action: ThreatAction.START,
        locationSource: ClaimLocationSource.DEFAULT,
        contextRelation: ClaimContextRelation.NONE,
        locationPlaceholder: null,
        contextRawMessageId: null,
        replyDepth: null,
      },
    ],
    locationPlaceholders: {},
    resolvedClaims: [
      {
        ...donorContinuation,
        index: 0,
        locationSource: ClaimLocationSource.DEFAULT,
        contextRelation: ClaimContextRelation.NONE,
        contextRawMessageId: null,
        replyDepth: null,
        locationMention: {
          text: null,
          start: null,
          end: null,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: 'community-donor-default',
          settlementId: null,
        },
      },
    ],
  };
}

/** Current text has no place; the only target is in the parent message. */
function replyOnlyState(text: string): ProcessingState {
  const state = noLocationState(text);
  state.reply.chain = liveState().reply.chain;
  return state;
}

function replyOnlyRow(text: string): Record<string, unknown> {
  const parent = (datasetRow().replyContextChain as unknown[])[0];
  return {
    ...noLocationRow(text),
    replyContextChain: [parent],
    locationAllowlists: {
      currentRegionIds: [],
      replyItems: [
        { rawMessageId: PARENT_ID, depth: 1, regionIds: [PORT_ALDIN] },
      ],
      defaultRegionId: null,
    },
  };
}

function defaultRegionState(text: string): ProcessingState {
  const state = noLocationState(text);
  state.message.defaultRegionId = DEFAULT_REGION;
  return state;
}

function defaultRegionRow(text: string): Record<string, unknown> {
  return {
    ...noLocationRow(text),
    defaultRegionId: DEFAULT_REGION,
    locationAllowlists: {
      currentRegionIds: [],
      replyItems: [],
      defaultRegionId: DEFAULT_REGION,
    },
  };
}

describe('actionable targets outside the current text (live/shadow/eval)', () => {
  const text = 'Still moving, be careful';

  it('resolves a reply-only target as a REPLY claim bound to the parent', async () => {
    const result = await threeWay(
      [
        singleClaimHit('a', 0.99, ClaimLocationSource.REPLY),
        singleClaimHit('b', 0.98, ClaimLocationSource.REPLY),
        singleClaimHit('c', 0.97, ClaimLocationSource.REPLY),
      ],
      replyOnlyState(text),
      replyOnlyRow(text),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]).toMatchObject({
      locationSource: ClaimLocationSource.REPLY,
      contextRelation: ClaimContextRelation.CONTINUATION,
      contextRawMessageId: PARENT_ID,
      replyDepth: 1,
      location: { communityId: PORT_ALDIN },
    });
    expect(JSON.stringify(result.claims)).not.toContain(DONOR_PARENT_ID);
  });

  it('resolves the source default region only through a DEFAULT donor claim', async () => {
    const result = await threeWay(
      [
        singleClaimHit('a', 0.99, ClaimLocationSource.DEFAULT),
        singleClaimHit('b', 0.98, ClaimLocationSource.DEFAULT),
        singleClaimHit('c', 0.97, ClaimLocationSource.DEFAULT),
      ],
      defaultRegionState(text),
      defaultRegionRow(text),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]).toMatchObject({
      locationSource: ClaimLocationSource.DEFAULT,
      location: { communityId: DEFAULT_REGION },
    });
  });

  it.each([ClaimLocationSource.CURRENT, ClaimLocationSource.REPLY])(
    'never turns a %s donor into a DEFAULT claim',
    async (source) => {
      const result = await threeWay(
        [
          singleClaimHit('a', 0.99, source),
          singleClaimHit('b', 0.98, source),
          singleClaimHit('c', 0.97, source),
        ],
        defaultRegionState(text),
        defaultRegionRow(text),
      );
      expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
      expect(result.claims).toEqual([]);
      expect(result.reasons).toContain('EXTRA_LOC');
    },
  );

  it('keeps a no-location advertisement ACCEPTED_NON_ACTIONABLE when a default region exists', async () => {
    const result = await threeWay(
      [
        negativeHit('n1', 0.995, 'src-1', 'ADVERTISEMENT'),
        negativeHit('n2', 0.99, 'src-2', 'ADVERTISEMENT'),
        negativeHit('n3', 0.985, 'src-3', 'ADVERTISEMENT'),
      ],
      defaultRegionState(AD_TEXT),
      defaultRegionRow(AD_TEXT),
    );
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE);
    expect(result.messageClass).toBe('ADVERTISEMENT');
  });

  it('stops both resolvers on an unresolved location, reporting only the shared blocker', async () => {
    const unresolvedText = 'Last one from Coldwater';
    const result = await threeWay(
      [
        twoClaimHit('a', 0.99),
        twoClaimHit('b', 0.98),
        negativeHit('n1', 0.995, 'src-1', 'SERVICE'),
        negativeHit('n2', 0.99, 'src-2', 'SERVICE'),
        negativeHit('n3', 0.985, 'src-3', 'SERVICE'),
      ],
      unresolvedState(unresolvedText),
      unresolvedRow(unresolvedText),
    );
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toEqual(['UNRESOLVED_FRAGMENTS']);
    expect(result.skeletonConsensus).toEqual([]);
    expect(result.conflictingSkeletonMargin).toBeNull();
  });
});
