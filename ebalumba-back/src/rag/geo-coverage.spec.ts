import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  RagQualityStatus,
  RagShadowGateDecision,
  RegionType,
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
  PARENT_COVERAGE_NOT_PROVEN,
  PARENT_USAGE_CONFLICT,
} from './geo-coverage';
import {
  evaluateLocalResolution,
  type LocalResolutionQuery,
} from './local-resolution-core';
import { ragGateConfigFrom } from './rag-gate-config';
import {
  RagTextCanonicalizer,
  type CanonicalLocationSpan,
} from './rag-text-canonicalizer';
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
import {
  TEST_GEO_COUNTRY,
  geoOf,
  inStateGeo,
  stateGeo,
} from './dataset/fixtures/placeholder-geo';

const GATE = ragGateConfigFrom({
  similarityThreshold: DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  minVerifiedNeighbors: DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  minSkeletonAgreement: DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  topK: DEFAULT_RAG_TOP_K,
  ignoreSimilarityThreshold: DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
});

const S_SOUTHPORT = 'state-southport';
const C_BAYSIDE = 'community-bayside';

function span(
  text: string,
  fragment: string,
  regionId: string,
  geo: CanonicalLocationSpan['geo'],
): CanonicalLocationSpan {
  const start = text.indexOf(fragment);
  return { start, end: start + fragment.length, text: fragment, regionId, geo };
}

function query(
  text: string,
  mentions: CanonicalLocationSpan[],
  replies: Array<{ text: string; mentions: CanonicalLocationSpan[] }> = [],
): LocalResolutionQuery {
  const context = new RagTextCanonicalizer().canonicalizeContext({
    currentText: text,
    currentMentions: mentions,
    currentRawMessageId: 'raw-q',
    replies: replies.map((reply, index) => ({
      ...reply,
      rawMessageId: `raw-parent-${index}`,
      depth: index + 1,
    })),
  });
  const regionIds = [
    ...mentions,
    ...replies.flatMap((reply) => reply.mentions),
  ].map((item) => item.regionId as string);
  return {
    contextRepresentation: context.contextRepresentation,
    locationPlaceholders: context.locationPlaceholders,
    allowlist: {
      currentRegionIds: new Set(regionIds),
      replyItems: replies.map((reply, index) => ({
        rawMessageId: `raw-parent-${index}`,
        depth: index + 1,
        regionIds: new Set(
          reply.mentions.map((item) => item.regionId as string),
        ),
      })),
      defaultRegionId: null,
    },
    unresolvedMentionCount: 0,
    locationMentionCount: mentions.length,
    currentMessageText: text,
    currentRawMessageId: 'raw-q',
    deterministicHints: [],
    mentionedModels: [],
    sourceWeight: 0.5,
    sourceNamespace: 'tg:q',
    sourceEmojiTokens: [],
    sourceEmojiScopeRequired: false,
  };
}

/** `STATE_1:\nstorm cell heading toward COMMUNITY_1_1`. */
function stateAndChild(): LocalResolutionQuery {
  const text = 'Southport:\nstorm cell heading toward Bayside';
  return query(text, [
    span(text, 'Southport', S_SOUTHPORT, stateGeo(S_SOUTHPORT)),
    span(text, 'Bayside', C_BAYSIDE, inStateGeo(S_SOUTHPORT)),
  ]);
}

// ---- donors ---------------------------------------------------------------

type DonorShape = Record<
  string,
  'STATE' | 'COMMUNITY' | 'COMMUNITY_OTHER_STATE'
>;

function donorMapping(
  id: string,
  shape: DonorShape,
): LocationPlaceholderMapping {
  const country = `d-${id}-country`;
  const state = `d-${id}-state`;
  const other = `d-${id}-other-state`;
  return Object.fromEntries(
    Object.entries(shape).map(([key, kind]) => {
      const regionId = kind === 'STATE' ? state : `d-${id}-${key}`;
      const geo =
        kind === 'STATE'
          ? geoOf(state, RegionType.STATE, [
              { id: country, type: RegionType.COUNTRY },
            ])
          : geoOf(regionId, RegionType.COMMUNITY, [
              { id: country, type: RegionType.COUNTRY },
              {
                id: kind === 'COMMUNITY' ? state : other,
                type: RegionType.STATE,
              },
            ]);
      return [
        key,
        {
          regionId,
          provenance: ClaimLocationSource.CURRENT,
          regionType: geo.regionType,
          stateGroup: 1,
          typeOrdinal: kind === 'STATE' ? null : Number(key.split('_').pop()),
          stateAncestorId: geo.stateAncestorId,
          ancestors: [...geo.ancestors],
          ancestorIds: [...geo.ancestorIds],
        },
      ];
    }),
  );
}

function donor(
  id: string,
  shape: DonorShape,
  used: Array<[placeholder: string, scope: ThreatScope]>,
  score: number,
): VerifiedExperienceHit {
  const mapping = donorMapping(id, shape);
  const skeleton: ClaimSkeletonItem[] = used.map(([placeholder, scope]) => ({
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    role: LocationMentionRole.TARGET,
    scopeType: scope,
    movementDirection: null,
    infoHorizon: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    locationPlaceholder: placeholder,
  }));
  const claims: ResolvedClaim[] = used.map(([placeholder, scope], index) => ({
    index,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: placeholder,
      start: null,
      end: null,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId:
        scope === ThreatScope.STATE
          ? (mapping[placeholder]?.regionId ?? null)
          : null,
      communityId:
        scope === ThreatScope.COMMUNITY
          ? (mapping[placeholder]?.regionId ?? null)
          : null,
      settlementId: null,
    },
    evidenceText: 'e',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 's',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  }));
  return {
    experienceId: id,
    score,
    claimSkeleton: skeleton,
    locationPlaceholders: mapping,
    resolvedClaims: claims,
    processingPath: 'DETERMINISTIC',
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: 'tg:donor',
      qualityStatus: RagQualityStatus.VERIFIED,
      sourceNamespace: 'tg:donor',
    },
  };
}

const C = ThreatScope.COMMUNITY;
const S = ThreatScope.STATE;
const FULL: DonorShape = { STATE_1: 'STATE', COMMUNITY_1_1: 'COMMUNITY' };

function childOnlyDonors(count = 5, shape: DonorShape = FULL) {
  return Array.from({ length: count }, (_, index) =>
    donor(`c${index}`, shape, [['COMMUNITY_1_1', C]], 0.99 - index * 0.004),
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

describe('geo parent coverage', () => {
  it('covers the parent when every consensus neighbour has it unused and uses the child', () => {
    const result = evaluate(stateAndChild(), childOnlyDonors());

    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      C_BAYSIDE,
    ]);
  });

  it('not proven when the consensus neighbours have no analogous parent', () => {
    const result = evaluate(
      stateAndChild(),
      childOnlyDonors(5, { COMMUNITY_1_1: 'COMMUNITY' }),
    );

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['UNUSED_LOC', PARENT_COVERAGE_NOT_PROVEN]),
    );
  });

  it('a same-key neighbour without the proven relation is integrity-invalid and never counts', () => {
    // Same group but another state ancestor: STATE_GROUP_CONFLICT under the
    // grammar, so it is filtered before consensus and cannot prove coverage.
    const unrelated = (id: string) =>
      donor(
        id,
        { STATE_1: 'STATE', COMMUNITY_1_1: 'COMMUNITY_OTHER_STATE' },
        [['COMMUNITY_1_1', C]],
        0.999,
      );
    const alone = evaluate(stateAndChild(), [
      unrelated('u1'),
      unrelated('u2'),
      unrelated('u3'),
    ]);
    const mixed = evaluate(stateAndChild(), [
      unrelated('u1'),
      ...childOnlyDonors(4),
    ]);

    expect(alone.integrity.filtered).toBe(3);
    expect(alone.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(alone.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
    expect(mixed.integrity.filtered).toBe(1);
    expect(mixed.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
  });

  it('a close neighbour using the parent as a claim vetoes coverage: PARENT_USAGE_CONFLICT', () => {
    const donors = [
      ...childOnlyDonors(4),
      donor(
        'parent-user',
        FULL,
        [
          ['STATE_1', S],
          ['COMMUNITY_1_1', C],
        ],
        0.975,
      ),
    ];
    const result = evaluate(stateAndChild(), donors);

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain(PARENT_USAGE_CONFLICT);
    expect(result.claims).toEqual([]);
  });

  describe('the veto looks past Top-K (topK = 5)', () => {
    const parentUser = (score: number) =>
      donor(
        'sixth-parent-user',
        FULL,
        [
          ['STATE_1', S],
          ['COMMUNITY_1_1', C],
        ],
        score,
      );

    it('a valid sixth neighbour inside the conflict margin claiming the parent vetoes', () => {
      // Five child-only neighbours: min consensus 0.974, conflict floor 0.954.
      const result = evaluate(stateAndChild(), [
        ...childOnlyDonors(5),
        parentUser(0.96),
      ]);

      expect(GATE.topK).toBe(5);
      expect(result.neighbors.map((item) => item.experienceId)).not.toContain(
        'sixth-parent-user',
      );
      expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
      expect(result.reasons).toContain(PARENT_USAGE_CONFLICT);
      expect(result.claims).toEqual([]);
    });

    it('the same sixth neighbour below the margin does not veto', () => {
      const result = evaluate(stateAndChild(), [
        ...childOnlyDonors(5),
        parentUser(0.94),
      ]);

      expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
      expect(result.reasons).toEqual([]);
    });

    it('a structurally invalid sixth neighbour inside the margin does not veto', () => {
      const broken = parentUser(0.96);
      (broken.resolvedClaims as ResolvedClaim[])[0].location.stateId =
        'somewhere-else';
      const result = evaluate(stateAndChild(), [...childOnlyDonors(5), broken]);

      expect(result.integrity.filtered).toBe(1);
      expect(result.reasons).not.toContain(PARENT_USAGE_CONFLICT);
      expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    });
  });

  it('an integrity-filtered neighbour neither proves nor vetoes coverage', () => {
    const broken = donor(
      'broken',
      FULL,
      [
        ['STATE_1', S],
        ['COMMUNITY_1_1', C],
      ],
      0.995,
    );
    // Structurally invalid: the skeleton says STATE_1 but its region differs.
    (broken.resolvedClaims as ResolvedClaim[])[0].location.stateId =
      'somewhere-else';
    const result = evaluate(stateAndChild(), [broken, ...childOnlyDonors()]);

    expect(result.integrity.filtered).toBe(1);
    expect(result.reasons).not.toContain(PARENT_USAGE_CONFLICT);
    expect(result.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
  });

  it('a parent that also occurs in a reply is not covered (REPLY coverage is not extended)', () => {
    const text = 'Southport:\nstorm cell heading toward Bayside';
    const localQuery = query(
      text,
      [
        span(text, 'Southport', S_SOUTHPORT, stateGeo(S_SOUTHPORT)),
        span(text, 'Bayside', C_BAYSIDE, inStateGeo(S_SOUTHPORT)),
      ],
      [
        {
          text: 'Southport: attention',
          mentions: [
            span(
              'Southport: attention',
              'Southport',
              S_SOUTHPORT,
              stateGeo(S_SOUTHPORT),
            ),
          ],
        },
      ],
    );
    const result = evaluate(localQuery, childOnlyDonors());

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('a COUNTRY is never covered', () => {
    const text = 'Arcadia: storm cell heading toward Bayside';
    const localQuery = query(text, [
      span(
        text,
        'Arcadia',
        TEST_GEO_COUNTRY,
        geoOf(TEST_GEO_COUNTRY, RegionType.COUNTRY, []),
      ),
      span(text, 'Bayside', C_BAYSIDE, inStateGeo(S_SOUTHPORT)),
    ]);
    const result = evaluate(
      localQuery,
      Array.from({ length: 5 }, (_, index) =>
        donor(
          `k${index}`,
          { COMMUNITY_1_1: 'COMMUNITY' },
          [['COMMUNITY_1_1', C]],
          0.99 - index * 0.004,
        ),
      ),
    );

    expect(Object.keys(localQuery.locationPlaceholders).sort()).toEqual([
      'COMMUNITY_1_1',
      'COUNTRY_1',
    ]);
    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
  });

  it('an unused leaf is never covered', () => {
    const text = 'Bayside, Sandmere storm cell';
    const localQuery = query(text, [
      span(text, 'Bayside', C_BAYSIDE, inStateGeo(S_SOUTHPORT)),
      span(text, 'Sandmere', 'community-sandmere', inStateGeo(S_SOUTHPORT)),
    ]);
    const result = evaluate(
      localQuery,
      Array.from({ length: 5 }, (_, index) =>
        donor(
          `l${index}`,
          { COMMUNITY_1_1: 'COMMUNITY', COMMUNITY_1_2: 'COMMUNITY' },
          [['COMMUNITY_1_1', C]],
          0.99 - index * 0.004,
        ),
      ),
    );

    expect(result.decision).toBe(RagShadowGateDecision.REJECTED);
    expect(result.reasons).toContain('UNUSED_LOC');
    expect(result.reasons).not.toContain(PARENT_COVERAGE_NOT_PROVEN);
  });
});
