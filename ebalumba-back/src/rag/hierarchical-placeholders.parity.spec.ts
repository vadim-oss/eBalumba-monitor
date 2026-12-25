import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  RagQualityStatus,
  RagShadowGateDecision,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import type { AppConfig } from '../common/config/app-config.service';
import {
  buildLocationAliasIndex,
  type LocationAliasIndexSnapshot,
} from '../geo/location-alias-index';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { LocationMentionOccurrence } from '../processing/claims/location-mentions';
import { mentionRegionGeo } from '../processing/claims/mention-region-geo';
import {
  lookupMentionsFromSnapshot,
  mentionCandidatesJson,
  resolvedRegionIdOf,
} from '../processing/testing/lookup-mentions-from-snapshot';
import { extractionSnapshot } from '../processing/message-understanding.service';
import { normalizeMessageText } from '../processing/nodes/normalize-message.node';
import { ProcessingState } from '../processing/state/processing-state';
import { mostSpecificClaimLocation } from './claim-skeleton';
import { localResolutionQueryFromDatasetRow } from './dataset/eval-query';
import { PARENT_USAGE_CONFLICT } from './geo-coverage';
import { evaluateLocalResolution } from './local-resolution-core';
import { ragGateConfigFrom } from './rag-gate-config';
import { RagLocalResolutionService } from './rag-local-resolution.service';
import {
  RagTextCanonicalizer,
  locationSpansFromExtractionSnapshot,
} from './rag-text-canonicalizer';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_TOP_K,
  DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
  DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
} from './rag.constants';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  CURRENT_EXPECTED_VERSIONS,
  currentHitVersions,
} from './dataset/fixtures/integrity-rows';
import {
  CHARACTERIZATION_ALIASES,
  CHARACTERIZATION_COMMUNITY_OAKRIDGE,
  CHARACTERIZATION_COMMUNITY_HEATHERTON,
  CHARACTERIZATION_COMMUNITY_ASHFORD,
  CHARACTERIZATION_COMMUNITY_SEABROOK,
  CHARACTERIZATION_REGIONS,
  CHARACTERIZATION_STATE_EASTMARCH,
  CHARACTERIZATION_STATE_ARCADIA_CITY,
  CHARACTERIZATION_STATE_LAKESHIRE,
  characterizationAliasSnapshot,
} from './dataset/fixtures/hierarchical-location-characterization-catalog';

/**
 * Hierarchical placeholder coverage, the same through live resolution, shadow
 * evaluation (persisted extraction snapshot) and the offline eval (dataset
 * row). Query and donor representations come from the alias lookup, geo
 * chains and the canonicalizer; nothing depends on punctuation or text layout.
 */

const SOURCE = 'tg:parity';
const DONOR_SOURCE = 'tg:parity-donor';

const GATE_NUMBERS = {
  similarityThreshold: DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  minVerifiedNeighbors: DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  minSkeletonAgreement: DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  topK: DEFAULT_RAG_TOP_K,
  ignoreSimilarityThreshold: DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
};
const GATE = ragGateConfigFrom(GATE_NUMBERS);

/**
 * Test variant of the same catalogue slice without the alias that makes
 * "arcadia city" ambiguous (a Seabrook hamlet): only the city-state case needs
 * the city resolved; the ambiguity itself is pinned by the characterization
 * spec.
 */
function arcadiaCityResolvedSnapshot(): LocationAliasIndexSnapshot {
  return buildLocationAliasIndex(
    CHARACTERIZATION_ALIASES.filter(
      (alias) => alias.regionId !== CHARACTERIZATION_COMMUNITY_SEABROOK,
    ),
    CHARACTERIZATION_REGIONS,
  );
}

interface Parsed {
  text: string;
  normalizedText: string;
  mentions: LocationMentionOccurrence[];
}

function parse(
  text: string,
  snapshot = characterizationAliasSnapshot(),
): Parsed {
  return {
    text,
    normalizedText: normalizeMessageText(text).normalizedText,
    mentions: lookupMentionsFromSnapshot({
      snapshot,
      text,
      sourceId: 'source-parity',
      defaultRegionId: null,
    }),
  };
}

// ---- donors through the real pipeline --------------------------------------

function claimOn(regionId: string, index: number): ResolvedClaim {
  const state = regionId.includes('state');
  return {
    index,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: null,
      start: null,
      end: null,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: state ? regionId : null,
      communityId: state ? null : regionId,
      settlementId: null,
    },
    evidenceText: 'donor evidence',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 'donor summary',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

/** A VERIFIED donor: its text parsed and canonicalized like any message. */
function donor(
  id: string,
  text: string,
  claimedRegionIds: string[],
  score: number,
  snapshot?: LocationAliasIndexSnapshot,
): VerifiedExperienceHit {
  const parsed = parse(text, snapshot);
  const claims = claimedRegionIds.map((regionId, index) =>
    claimOn(regionId, index),
  );
  const context = new RagTextCanonicalizer().canonicalizeContext({
    currentText: parsed.normalizedText,
    currentMentions: locationSpansFromExtractionSnapshot({
      locationMentions: parsed.mentions,
    }),
    currentRawMessageId: `raw-${id}`,
    claims,
  });
  for (const [index, item] of context.claimSkeleton.entries()) {
    if (!item.locationPlaceholder) {
      throw new Error(
        `donor ${id}: claim ${index} on ${mostSpecificClaimLocation(claims[index]).regionId} has no placeholder`,
      );
    }
  }
  return {
    experienceId: id,
    score,
    claimSkeleton: context.claimSkeleton,
    locationPlaceholders: context.locationPlaceholders,
    resolvedClaims: claims,
    processingPath: 'DETERMINISTIC',
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: DONOR_SOURCE,
      qualityStatus: RagQualityStatus.VERIFIED,
      sourceNamespace: DONOR_SOURCE,
    },
  };
}

function donors(
  count: number,
  text: string,
  claimed: string[],
  snapshot?: LocationAliasIndexSnapshot,
  firstScore = 0.99,
): VerifiedExperienceHit[] {
  return Array.from({ length: count }, (_, index) =>
    donor(
      `${claimed.join('+')}-${index}`,
      text,
      claimed,
      firstScore - index * 0.004,
      snapshot,
    ),
  );
}

// ---- the three paths --------------------------------------------------------

function service(hits: VerifiedExperienceHit[]) {
  const embeddings = {
    name: 'local-transformers',
    embedQuery: async () => [1, 0],
    embedDocument: async () => [1, 0],
    embedDocumentBatch: async () => [],
  } as unknown as EmbeddingProvider;
  return new RagLocalResolutionService(
    { searchVerifiedExperience: jest.fn(async () => hits) } as never,
    new RagTextCanonicalizer(),
    { currentRevision: async () => 1 } as never,
    embeddings,
    {
      rag: {
        vectorAutoResolveThreshold: () => GATE_NUMBERS.similarityThreshold,
        vectorAutoIgnoreThreshold: () => GATE_NUMBERS.ignoreSimilarityThreshold,
        minVerifiedNeighbors: () => GATE_NUMBERS.minVerifiedNeighbors,
        autoIgnoreMinVerifiedNeighbors: () => GATE.ignoreMinVerifiedNeighbors,
        minSkeletonAgreement: () => GATE_NUMBERS.minSkeletonAgreement,
        autoIgnoreMinClassAgreement: () => GATE.ignoreMinClassAgreement,
        topK: () => GATE_NUMBERS.topK,
        retrievalMode: () => 'vector' as const,
      },
      ai: {
        embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
      },
    } as AppConfig,
  );
}

function liveState(query: Parsed): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-parity',
    text: query.text,
    sourceId: 'source-parity',
  } as RawMessage);
  state.normalization.text = query.normalizedText;
  state.extraction.locationMentions = query.mentions;
  state.normalization.sourceNamespace = SOURCE;
  state.message.sourceWeight = 0.5;
  return state;
}

/** The dataset row for the same message, with per-mention typed ancestry. */
function datasetRow(query: Parsed): Record<string, unknown> {
  return {
    id: 'row-parity',
    sourceId: 'source-parity',
    sourceNamespace: SOURCE,
    text: query.text,
    normalizedText: query.normalizedText,
    locationMentions: query.mentions.map((mention) => ({
      start: mention.start,
      end: mention.end,
      text: mention.text,
      resolvedRegionId: resolvedRegionIdOf(mention),
      candidates: mentionCandidatesJson(mention),
      regionGeo: mentionRegionGeo([mention.resolvedHit, ...mention.candidates]),
    })),
    replyContextChain: [],
    locationAllowlists: {
      currentRegionIds: [
        ...new Set(
          query.mentions.flatMap((mention) =>
            mention.candidates.map((hit) => hit.region.id),
          ),
        ),
      ],
      replyItems: [],
      defaultRegionId: null,
    },
  };
}

async function threeWay(query: Parsed, hits: VerifiedExperienceHit[]) {
  const local = service(hits);
  const state = liveState(query);
  const live = await local.resolve(local.queryFromState(state));
  const shadow = await local.resolve(
    local.queryFromSnapshots({
      currentMessageSnapshot: {
        id: state.message.raw.id,
        text: state.message.raw.text,
        normalizedText: state.normalization.text,
        sourceNamespace: SOURCE,
        sourceWeight: 0.5,
        defaultRegionId: null,
      },
      extractionSnapshot: JSON.parse(
        JSON.stringify(extractionSnapshot(state)),
      ) as unknown,
      replyContextSnapshot: null,
    }),
  );
  const offline = evaluateLocalResolution({
    query: localResolutionQueryFromDatasetRow(
      datasetRow(query),
      new RagTextCanonicalizer(),
    ).query,
    hits,
    gate: GATE,
    expectedVersions: CURRENT_EXPECTED_VERSIONS,
  });
  for (const other of [shadow, offline]) {
    expect(other.decision).toBe(live.decision);
    expect(other.reasons).toEqual(live.reasons);
    expect(other.claims).toEqual(live.claims);
    expect(other.integrity).toEqual(live.integrity);
  }
  return live;
}

function communities(claims: ResolvedClaim[]) {
  return claims.map(
    (claim) => claim.location.communityId ?? claim.location.stateId,
  );
}

const ASHFORD = CHARACTERIZATION_COMMUNITY_ASHFORD;
const OAKRIDGE = CHARACTERIZATION_COMMUNITY_OAKRIDGE;
const HEATHERTON = CHARACTERIZATION_COMMUNITY_HEATHERTON;
const EASTMARCH_STATE = CHARACTERIZATION_STATE_EASTMARCH;

const HEADER_QUERY = 'Across the Marches:\nhail threat toward Ashford';
const BRACKET_QUERY = 'Ashford (Eastmarch state) hail threat';
const BRACKET_DONOR = 'Oakridge (Eastmarch state) hail threat';
const HEADER_DONOR = 'Across the Marches:\nhail threat toward Oakridge';

describe('hierarchical coverage parity live / shadow / offline', () => {
  it('positive: STATE_1 header, bracket-form donors claim only the child → one child claim', async () => {
    expect(parse(HEADER_QUERY).mentions).toHaveLength(2);
    const result = await threeWay(
      parse(HEADER_QUERY),
      donors(5, BRACKET_DONOR, [OAKRIDGE]),
    );

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(communities(result.claims)).toEqual([ASHFORD]);
  });

  it('positive: COMMUNITY_1_1 (STATE_1), header-form donors → the same general coverage', async () => {
    const result = await threeWay(
      parse(BRACKET_QUERY),
      donors(5, HEADER_DONOR, [OAKRIDGE]),
    );

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(communities(result.claims)).toEqual([ASHFORD]);
  });

  it('parent and child both claimed by consensus → both claims', async () => {
    const result = await threeWay(
      parse(HEADER_QUERY),
      donors(5, HEADER_DONOR, [EASTMARCH_STATE, OAKRIDGE]),
    );

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(communities(result.claims)).toEqual([EASTMARCH_STATE, ASHFORD]);
  });

  it('unrelated state group (source geo error, Heatherton under Eastmarch) → UNUSED_LOC', async () => {
    const query = parse('Across the Marches:\nhail threat toward Heatherton');
    const result = await threeWay(
      query,
      donors(5, 'Highmoor: hail threat toward Oakridge', [OAKRIDGE]),
    );

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('parent only: descendants exist only in the catalogue → parent not covered, UNUSED_LOC', async () => {
    const query = parse('Across the Marches: hail threat');
    expect(
      query.mentions.map((mention) => mention.resolvedHit?.region.id),
    ).toEqual([EASTMARCH_STATE]);
    // Its communities are in the catalogue, none is mentioned.
    expect(
      CHARACTERIZATION_REGIONS.filter(
        (region) => region.parentId === EASTMARCH_STATE,
      ).length,
    ).toBeGreaterThan(0);
    const result = await threeWay(query, donors(5, HEADER_DONOR, [OAKRIDGE]));

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
    expect(result.claims).toEqual([]);
  });

  it('unused leaf → UNUSED_LOC', async () => {
    const result = await threeWay(
      parse('Thornbury, Ashford hail threat'),
      donors(5, 'Oakridge, Ashford hail threat', [OAKRIDGE]),
    );

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('route with an unused origin leaf → UNUSED_LOC → LLM', async () => {
    const result = await threeWay(
      parse('Hail from Ashford toward Oakridge'),
      donors(5, 'Hail from Thornbury toward Ashford', [ASHFORD]),
    );

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('conflict: part of the neighbours claim the parent → rejected, no claims', async () => {
    const result = await threeWay(parse(HEADER_QUERY), [
      ...donors(3, BRACKET_DONOR, [OAKRIDGE]),
      ...donors(2, HEADER_DONOR, [EASTMARCH_STATE, OAKRIDGE], undefined, 0.975),
    ]);

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.claims).toEqual([]);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['SKELETON_DISAGREEMENT', PARENT_USAGE_CONFLICT]),
    );
  });

  it('multiple state groups do not mix: each parent covered by its own child', async () => {
    const query = parse(
      'Across the Marches: Ashford. Highmoor: Heatherton. hail threat',
    );
    const result = await threeWay(
      query,
      donors(
        5,
        'Across the Marches: Oakridge. Highmoor: Heatherton. hail threat',
        [OAKRIDGE, HEATHERTON],
      ),
    );

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(communities(result.claims)).toEqual([ASHFORD, HEATHERTON]);
  });

  it('no neighbours → INSUFFICIENT_VERIFIED_NEIGHBORS (LLM fallback)', async () => {
    const result = await threeWay(parse(HEADER_QUERY), []);

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('Arcadia City and Lakeshire are two independent states → UNUSED_LOC', async () => {
    const snapshot = arcadiaCityResolvedSnapshot();
    const query = parse('Arcadia City and the Lakes hail threat', snapshot);
    expect(
      query.mentions.map((mention) => mention.resolvedHit?.region.id),
    ).toEqual([
      CHARACTERIZATION_STATE_ARCADIA_CITY,
      CHARACTERIZATION_STATE_LAKESHIRE,
    ]);
    const result = await threeWay(
      query,
      donors(
        5,
        'Arcadia City and the Lakes hail threat',
        [CHARACTERIZATION_STATE_ARCADIA_CITY],
        snapshot,
      ),
    );

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });
});
