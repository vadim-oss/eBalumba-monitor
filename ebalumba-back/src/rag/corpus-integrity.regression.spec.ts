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
  ThreatScope,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import {
  RagTextCanonicalizer,
  type CanonicalLocationSpan,
} from './rag-text-canonicalizer';
import {
  evaluateLocalResolution,
  type LocalResolutionQuery,
} from './local-resolution-core';
import { ragGateConfigFrom } from './rag-gate-config';
import { validateRagExperienceIntegrity } from './rag-experience-integrity';
import {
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
import type { PlaceholderGeo } from './hierarchical-placeholders';
import { inStateGeo, stateGeo } from './dataset/fixtures/placeholder-geo';

const GATE = ragGateConfigFrom({
  similarityThreshold: DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  minVerifiedNeighbors: DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  minSkeletonAgreement: DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  topK: DEFAULT_RAG_TOP_K,
  ignoreSimilarityThreshold: DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
});

const NEIGHBOUR_SCORE = 0.97098;
const QUERY_SOURCE = 'tg:external:1';
const NEIGHBOUR_SOURCE = 'tg:channel:2';
const QUERY_RAW_ID = 'raw-query-bayside';

const BAYSIDE = 'community-bayside';
const SOUTHPORT_STATE = 'state-southport';
const SANDMERE = 'community-sandmere';
const DONOR_COMMUNITY = 'community-donor';
const DONOR_STATE = 'state-donor';
const COPPERTON_A = 'community-copperton-a';
const COPPERTON_B = 'community-copperton-b';

/** Bayside and Sandmere are Southport state communities (one state group). */
const PORT_ALDIN_COMMUNITY_GEO = inStateGeo(SOUTHPORT_STATE);
const DONOR_GEO = inStateGeo(DONOR_STATE);

const WILDFIRE_TAIL = 'Wildfire threat. Take shelter immediately!';
const QUALIFIED_TEXT = `Bayside (Southport state) ${WILDFIRE_TAIL}`;
const PLAIN_TEXT = `Bayside ${WILDFIRE_TAIL}`;
const TWO_TARGETS_TEXT = `Bayside, Sandmere ${WILDFIRE_TAIL}`;

const canonicalizer = new RagTextCanonicalizer();

function span(
  text: string,
  fragment: string,
  regionId: string,
  geo: PlaceholderGeo,
): CanonicalLocationSpan {
  const start = text.indexOf(fragment);
  if (start < 0) {
    throw new Error(`fragment not found: ${fragment}`);
  }
  return { start, end: start + fragment.length, text: fragment, regionId, geo };
}

/** The query exactly as the canonicalizer builds it from the current message. */
function query(
  text: string,
  mentions: CanonicalLocationSpan[],
): LocalResolutionQuery {
  const context = canonicalizer.canonicalizeContext({
    currentText: text,
    currentMentions: mentions,
    currentRawMessageId: QUERY_RAW_ID,
  });
  return {
    contextRepresentation: context.contextRepresentation,
    locationPlaceholders: context.locationPlaceholders,
    allowlist: {
      currentRegionIds: new Set(
        mentions.map((item) => item.regionId as string),
      ),
      replyItems: [],
      defaultRegionId: null,
    },
    unresolvedMentionCount: 0,
    locationMentionCount: mentions.length,
    currentMessageText: text,
    currentRawMessageId: QUERY_RAW_ID,
    deterministicHints: [],
    mentionedModels: [],
    sourceWeight: 0.5,
    sourceNamespace: QUERY_SOURCE,
    sourceEmojiTokens: [],
    sourceEmojiScopeRequired: false,
  };
}

/** `Bayside (Southport state)`: COMMUNITY_1_1 (STATE_1). */
function qualifiedQuery(): LocalResolutionQuery {
  return query(QUALIFIED_TEXT, [
    span(QUALIFIED_TEXT, 'Bayside', BAYSIDE, PORT_ALDIN_COMMUNITY_GEO),
    span(
      QUALIFIED_TEXT,
      'Southport state',
      SOUTHPORT_STATE,
      stateGeo(SOUTHPORT_STATE),
    ),
  ]);
}

function plainQuery(): LocalResolutionQuery {
  return query(PLAIN_TEXT, [
    span(PLAIN_TEXT, 'Bayside', BAYSIDE, PORT_ALDIN_COMMUNITY_GEO),
  ]);
}

/** Two independent targets: neither location is an ancestor of the other. */
function twoTargetsQuery(): LocalResolutionQuery {
  return query(TWO_TARGETS_TEXT, [
    span(TWO_TARGETS_TEXT, 'Bayside', BAYSIDE, PORT_ALDIN_COMMUNITY_GEO),
    span(TWO_TARGETS_TEXT, 'Sandmere', SANDMERE, PORT_ALDIN_COMMUNITY_GEO),
  ]);
}

function wildfireClaim(communityId: string): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.WILDFIRE,
    locationMention: {
      text: 'COMMUNITY_1_1',
      start: 0,
      end: 5,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: null,
      communityId,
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

function wildfireSkeleton(
  locationPlaceholder: string | null,
): ClaimSkeletonItem[] {
  return [
    {
      kind: SignalKind.THREAT,
      action: ThreatAction.START,
      threatType: ThreatType.WILDFIRE,
      role: LocationMentionRole.TARGET,
      scopeType: ThreatScope.COMMUNITY,
      movementDirection: null,
      infoHorizon: null,
      locationSource: ClaimLocationSource.CURRENT,
      contextRelation: ClaimContextRelation.NONE,
      locationPlaceholder,
    },
  ];
}

function neighbour(
  id: string,
  fields: Pick<
    VerifiedExperienceHit,
    'claimSkeleton' | 'locationPlaceholders' | 'resolvedClaims'
  >,
): VerifiedExperienceHit {
  return {
    experienceId: id,
    score: NEIGHBOUR_SCORE,
    ...fields,
    processingPath: 'DETERMINISTIC',
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: NEIGHBOUR_SOURCE,
      qualityStatus: RagQualityStatus.VERIFIED,
      sourceNamespace: NEIGHBOUR_SOURCE,
    },
  };
}

/** Two independent donor texts; the mechanism never looks at punctuation. */
type DonorForm = 'BRACKET' | 'HEADER';

const DONOR_TEXT: Record<DonorForm, string> = {
  BRACKET: `Port Aldin (Southport state) ${WILDFIRE_TAIL}`,
  HEADER: `Southport state:\nWildfire near port aldin. ${WILDFIRE_TAIL}`,
};

/**
 * Structurally valid hierarchical neighbour built by the real canonicalizer:
 * its representation has STATE_1 and COMMUNITY_1_1 with the proven relation
 * STATE_1 → COMMUNITY_1_1, and its only claim (skeleton) is on COMMUNITY_1_1;
 * STATE_1 is mentioned but never claimed.
 */
function validNeighbour(id: string, form: DonorForm): VerifiedExperienceHit {
  const text = DONOR_TEXT[form];
  const community = form === 'BRACKET' ? 'Port Aldin' : 'port aldin';
  const claim = wildfireClaim(DONOR_COMMUNITY);
  const context = canonicalizer.canonicalizeContext({
    currentText: text,
    currentMentions: [
      span(text, community, DONOR_COMMUNITY, DONOR_GEO),
      span(text, 'Southport state', DONOR_STATE, stateGeo(DONOR_STATE)),
    ],
    currentRawMessageId: `raw-${id}`,
    claims: [claim],
  });
  return neighbour(id, {
    claimSkeleton: context.claimSkeleton,
    locationPlaceholders: context.locationPlaceholders,
    resolvedClaims: [claim],
  });
}

/**
 * The corrupted VERIFIED Copperton row: the claim carries the community
 * Gemini picked, but its placeholder stayed unresolved (UNRESOLVED_1) with two
 * candidates, so the
 * skeleton could not bind a placeholder.
 */
function corruptedNeighbour(id: string): VerifiedExperienceHit {
  return neighbour(id, {
    claimSkeleton: wildfireSkeleton(null),
    locationPlaceholders: {
      UNRESOLVED_1: {
        regionId: null,
        unresolved: true,
        provenance: ClaimLocationSource.CURRENT,
        candidateGroup: [
          { regionId: COPPERTON_A, regionType: 'COMMUNITY' },
          { regionId: COPPERTON_B, regionType: 'COMMUNITY' },
        ],
      },
    },
    resolvedClaims: [wildfireClaim(COPPERTON_A)],
  });
}

/** Alternating donor forms: bracket and header texts vote together. */
function formOf(index: number): DonorForm {
  return index % 2 === 1 ? 'BRACKET' : 'HEADER';
}

function fourValidAndCorrupted(): VerifiedExperienceHit[] {
  return [
    ...[1, 2, 3, 4].map((index) =>
      validNeighbour(`valid-${index}`, formOf(index)),
    ),
    corruptedNeighbour('copperton'),
  ];
}

function fiveValid(): VerifiedExperienceHit[] {
  return [1, 2, 3, 4, 5].map((index) =>
    validNeighbour(`valid-${index}`, formOf(index)),
  );
}

function evaluate(
  localQuery: LocalResolutionQuery,
  hits: VerifiedExperienceHit[],
) {
  return evaluateLocalResolution({
    query: localQuery,
    hits,
    gate: GATE,
    expectedVersions: CURRENT_EXPECTED_VERSIONS,
  });
}

function groupCounts(skeletonConsensus: unknown): number[] {
  return (skeletonConsensus as Array<{ count: number }>).map(
    (group) => group.count,
  );
}

// The corrupted neighbour is dropped by the integrity filter before
// consensus; the state is a proven parent covered by the used Bayside
// target under strict hierarchical VERIFIED consensus. Only the diagnostic
// reasons of the case are asserted.
describe('RAG corpus integrity regression: Bayside wildfire case, geo coverage', () => {
  it('donors carry STATE_1 → COMMUNITY_1_1 in both text forms and claim only the child', () => {
    for (const form of ['BRACKET', 'HEADER'] as const) {
      const donor = validNeighbour(`probe-${form}`, form);
      const mapping = donor.locationPlaceholders as LocationPlaceholderMapping;

      expect(Object.keys(mapping).sort()).toEqual(['COMMUNITY_1_1', 'STATE_1']);
      expect(mapping.COMMUNITY_1_1?.ancestorIds).toContain(
        mapping.STATE_1?.regionId,
      );
      expect(
        (donor.claimSkeleton as ClaimSkeletonItem[]).map(
          (item) => item.locationPlaceholder,
        ),
      ).toEqual(['COMMUNITY_1_1']);
    }
    expect(qualifiedQuery().contextRepresentation).toContain(
      'COMMUNITY_1_1 (STATE_1)',
    );
  });

  it('a: four hierarchical neighbours vote, the corrupted one is filtered; one claim on Bayside', () => {
    const result = evaluate(qualifiedQuery(), fourValidAndCorrupted());

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(groupCounts(result.skeletonConsensus)).toEqual([4]);
    expect(result.integrity).toEqual({
      checked: 5,
      filtered: 1,
      reasonCounts: { TARGET_PLACEHOLDER_MISSING: 1 },
      windowExhausted: false,
    });
    expect(result.neighbors.map((item) => item.experienceId)).not.toContain(
      'copperton',
    );
    expectOneBaysideClaim(result.claims);
  });

  it('b: five hierarchical neighbours accept one child claim, none on the state', () => {
    const result = evaluate(qualifiedQuery(), fiveValid());

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(groupCounts(result.skeletonConsensus)).toEqual([5]);
    expectOneBaysideClaim(result.claims);
  });
});

function expectOneBaysideClaim(claims: ResolvedClaim[]): void {
  expect(claims).toHaveLength(1);
  const [claim] = claims;
  expect(claim?.action).toBe(ThreatAction.START);
  expect(claim?.threatType).toBe(ThreatType.WILDFIRE);
  expect(claim?.location.communityId).toBe(BAYSIDE);
  expect(claim?.locationMention.text).toBe('Bayside');
  expect(JSON.stringify(claims)).not.toContain(`"${SOUTHPORT_STATE}"`);
}

// Integrity filter (permanent).
describe('RAG corpus integrity regression: Bayside wildfire case, integrity filter', () => {
  it('c: without the corrupted neighbour four valid ones accept Bayside', () => {
    const result = evaluate(plainQuery(), fourValidAndCorrupted());

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(groupCounts(result.skeletonConsensus)).toEqual([4]);
    expect(result.neighbors.map((item) => item.experienceId)).not.toContain(
      'copperton',
    );
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.location.communityId).toBe(BAYSIDE);
    expect(result.integrity.filtered).toBe(1);
  });
});

// Permanent invariants.
describe('RAG corpus integrity regression: Bayside wildfire case, invariants', () => {
  it('control: five valid neighbours and one target are accepted with the default gate', () => {
    const result = evaluate(plainQuery(), fiveValid());

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.reasons).toEqual([]);
    expect(result.claims).toHaveLength(1);
    const [claim] = result.claims;
    expect(claim?.action).toBe(ThreatAction.START);
    expect(claim?.threatType).toBe(ThreatType.WILDFIRE);
    expect(claim?.location.communityId).toBe(BAYSIDE);
    expect(claim?.locationMention.text).toBe('Bayside');
    expect(JSON.stringify(result.claims)).not.toContain(DONOR_COMMUNITY);
  });

  it('integrity validator: the four valid neighbours pass, the Copperton row is fatal', () => {
    const results = fourValidAndCorrupted().map((hit) => ({
      id: hit.experienceId,
      ...validateRagExperienceIntegrity(hit, { mode: 'STRUCTURAL_ONLY' }),
    }));

    expect(
      results.filter((result) => result.validForRetrieval).map((r) => r.id),
    ).toEqual(['valid-1', 'valid-2', 'valid-3', 'valid-4']);
    const corrupted = results.find((result) => result.id === 'copperton');
    expect(corrupted?.validForRetrieval).toBe(false);
    expect(corrupted?.fatalReasons).toEqual(['TARGET_PLACEHOLDER_MISSING']);
  });

  it('negative: a second independent location still rejects as UNUSED_LOC', () => {
    const result = evaluate(twoTargetsQuery(), fiveValid());

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
    expect(result.claims).toEqual([]);
  });
});
