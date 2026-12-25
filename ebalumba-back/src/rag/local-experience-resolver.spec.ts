import { inStateGeo } from './dataset/fixtures/placeholder-geo';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
  RagMismatchReason,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  resolveFromVerifiedNeighbors,
  type ResolverResult,
} from './local-experience-resolver';
import {
  compareResolvedClaims,
  falseEndMismatches,
} from './rag-claim-comparison';
import {
  actionableTargetMissing,
  unresolvedLocationBlockers,
} from './rag-confidence-gate';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';

const PORT_ALDIN = 'community-port-aldin';
const HIGHCRAG = 'community-highcrag';
const QUERY_MAP: LocationPlaceholderMapping = {
  COMMUNITY_1_1: { regionId: HIGHCRAG },
};

function claim(locationId: string, action = ThreatAction.START): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'loc',
      start: 0,
      end: 3,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: null,
      communityId: locationId,
      settlementId: null,
    },
    evidenceText: 'x',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 't',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

function skeleton(): ClaimSkeletonItem[] {
  return [
    {
      kind: SignalKind.THREAT,
      action: ThreatAction.START,
      threatType: ThreatType.STORM_WIND,
      role: LocationMentionRole.TARGET,
      scopeType: ThreatScope.COMMUNITY,
      movementDirection: null,
      infoHorizon: null,
      locationSource: ClaimLocationSource.CURRENT,
      contextRelation: ClaimContextRelation.NONE,
      locationPlaceholder: 'COMMUNITY_1_1',
    },
  ];
}

function hit(input: {
  id: string;
  score: number;
  regionId: string;
  action?: ThreatAction;
}): VerifiedExperienceHit {
  return {
    experienceId: input.id,
    score: input.score,
    claimSkeleton: skeleton().map((item) => ({
      ...item,
      action: input.action ?? item.action,
    })),
    locationPlaceholders: { COMMUNITY_1_1: { regionId: input.regionId } },
    resolvedClaims: [claim(input.regionId, input.action)],
    processingPath: 'DETERMINISTIC',
    provenance: {
      messageUnderstandingRunId: `run-${input.id}`,
      rawMessageId: `raw-${input.id}`,
      sourceId: 'src',
      qualityStatus: 'VERIFIED',
    },
  };
}

function failureReasons(result: ResolverResult): string[] {
  if (result.ok) {
    throw new Error('Expected resolver failure, got success');
  }
  return result.reasons;
}

function allowlist() {
  return {
    currentRegionIds: new Set([HIGHCRAG]),
    replyItems: [],
    defaultRegionId: null,
  };
}

describe('Local Experience Resolver and Confidence Gate', () => {
  it('rejects when the threshold passes but neighbours disagree', () => {
    const result = resolveFromVerifiedNeighbors({
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({
          id: 'b',
          score: 0.98,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
        hit({ id: 'c', score: 0.97, regionId: PORT_ALDIN }),
      ],
      queryPlaceholders: QUERY_MAP,
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toEqual(
      expect.arrayContaining(['SKELETON_DISAGREEMENT', 'CONFLICTING_SKELETON']),
    );
  });

  it('rejects a single high neighbour', () => {
    const result = resolveFromVerifiedNeighbors({
      hits: [hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN })],
      queryPlaceholders: QUERY_MAP,
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
  });

  it('accepts three agreeing VERIFIED neighbours and remaps location', () => {
    const result = resolveFromVerifiedNeighbors({
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.98, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.97, regionId: PORT_ALDIN }),
      ],
      queryPlaceholders: QUERY_MAP,
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims[0]?.location.communityId).toBe(HIGHCRAG);
      expect(JSON.stringify(result.claims)).not.toContain(PORT_ALDIN);
    }
  });

  it('rejects a conflicting skeleton with a close score', () => {
    const conflict = hit({
      id: 'x',
      score: 0.96,
      regionId: PORT_ALDIN,
      action: ThreatAction.END,
    });
    const result = resolveFromVerifiedNeighbors({
      hits: [
        hit({ id: 'a', score: 0.97, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.97, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.97, regionId: PORT_ALDIN }),
        conflict,
      ],
      queryPlaceholders: QUERY_MAP,
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 0.5,
      conflictingMargin: 0.02,
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toContain('CONFLICTING_SKELETON');
  });

  it('requires REPLY to match a current reply-chain item and does not copy donor ids', () => {
    const donorReplyId = '11111111-1111-4111-8111-111111111111';
    const currentReplyId = '22222222-2222-4222-8222-222222222222';
    const replyHit = hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN });
    (replyHit.resolvedClaims as ResolvedClaim[])[0].locationSource =
      ClaimLocationSource.REPLY;
    (replyHit.resolvedClaims as ResolvedClaim[])[0].contextRelation =
      ClaimContextRelation.CONTINUATION;
    (replyHit.resolvedClaims as ResolvedClaim[])[0].contextRawMessageId =
      donorReplyId;
    (replyHit.resolvedClaims as ResolvedClaim[])[0].replyDepth = 1;
    (replyHit.claimSkeleton as ClaimSkeletonItem[])[0].locationSource =
      ClaimLocationSource.REPLY;
    (replyHit.claimSkeleton as ClaimSkeletonItem[])[0].contextRelation =
      ClaimContextRelation.CONTINUATION;
    (replyHit.claimSkeleton as ClaimSkeletonItem[])[0].contextRawMessageId =
      donorReplyId;
    (replyHit.claimSkeleton as ClaimSkeletonItem[])[0].replyDepth = 1;
    (
      replyHit.locationPlaceholders as LocationPlaceholderMapping
    ).COMMUNITY_1_1 = {
      regionId: PORT_ALDIN,
      provenance: ClaimLocationSource.REPLY,
      rawMessageId: donorReplyId,
      replyRawMessageId: donorReplyId,
      replyDepth: 1,
    };
    const missing = resolveFromVerifiedNeighbors({
      hits: [replyHit, replyHit, replyHit],
      queryPlaceholders: {
        COMMUNITY_1_1: {
          regionId: HIGHCRAG,
          provenance: ClaimLocationSource.REPLY,
        },
      },
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(missing.ok).toBe(false);
    expect(failureReasons(missing).length).toBeGreaterThan(0);
    expect(
      failureReasons(missing).some(
        (reason) => reason === 'ALLOWLIST' || reason === 'SOURCE_MISMATCH',
      ),
    ).toBe(true);
    const ok = resolveFromVerifiedNeighbors({
      hits: [replyHit, replyHit, replyHit],
      queryPlaceholders: {
        COMMUNITY_1_1: {
          regionId: HIGHCRAG,
          provenance: ClaimLocationSource.REPLY,
          rawMessageId: currentReplyId,
          replyRawMessageId: currentReplyId,
          replyDepth: 1,
          mentionText: 'highcrag',
          start: 9,
          end: 17,
        },
      },
      allowlist: {
        currentRegionIds: new Set(),
        replyItems: [
          {
            rawMessageId: currentReplyId,
            depth: 1,
            regionIds: new Set([HIGHCRAG]),
          },
        ],
        defaultRegionId: null,
      },
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.claims[0]?.contextRawMessageId).toBe(currentReplyId);
      expect(ok.claims[0]?.replyDepth).toBe(1);
      expect(ok.claims[0]?.contextRawMessageId).not.toBe(donorReplyId);
    }
  });

  it('does not let CURRENT use a REPLY-only region or REPLY use a CURRENT-only region', () => {
    const currentHit = hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN });
    const replyOnly = resolveFromVerifiedNeighbors({
      hits: [currentHit, currentHit, currentHit],
      queryPlaceholders: QUERY_MAP,
      allowlist: {
        currentRegionIds: new Set(),
        replyItems: [
          {
            rawMessageId: '22222222-2222-4222-8222-222222222222',
            depth: 1,
            regionIds: new Set([HIGHCRAG]),
          },
        ],
        defaultRegionId: null,
      },
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(replyOnly.ok).toBe(false);
    expect(failureReasons(replyOnly)).toContain('ALLOWLIST');
    const replyHit = hit({ id: 'b', score: 0.99, regionId: PORT_ALDIN });
    (replyHit.resolvedClaims as ResolvedClaim[])[0].locationSource =
      ClaimLocationSource.REPLY;
    (replyHit.resolvedClaims as ResolvedClaim[])[0].contextRelation =
      ClaimContextRelation.CONTINUATION;
    (replyHit.resolvedClaims as ResolvedClaim[])[0].contextRawMessageId =
      '11111111-1111-4111-8111-111111111111';
    (replyHit.resolvedClaims as ResolvedClaim[])[0].replyDepth = 1;
    (replyHit.claimSkeleton as ClaimSkeletonItem[])[0].locationSource =
      ClaimLocationSource.REPLY;
    (replyHit.claimSkeleton as ClaimSkeletonItem[])[0].contextRelation =
      ClaimContextRelation.CONTINUATION;
    (
      replyHit.locationPlaceholders as LocationPlaceholderMapping
    ).COMMUNITY_1_1 = {
      regionId: PORT_ALDIN,
      provenance: ClaimLocationSource.REPLY,
      rawMessageId: '11111111-1111-4111-8111-111111111111',
      replyRawMessageId: '11111111-1111-4111-8111-111111111111',
      replyDepth: 1,
    };
    const currentOnly = resolveFromVerifiedNeighbors({
      hits: [replyHit, replyHit, replyHit],
      queryPlaceholders: {
        COMMUNITY_1_1: {
          regionId: HIGHCRAG,
          provenance: ClaimLocationSource.REPLY,
        },
      },
      allowlist: {
        currentRegionIds: new Set([HIGHCRAG]),
        replyItems: [],
        defaultRegionId: null,
      },
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(currentOnly.ok).toBe(false);
    expect(
      failureReasons(currentOnly).some(
        (reason) => reason === 'ALLOWLIST' || reason === 'SOURCE_MISMATCH',
      ),
    ).toBe(true);
  });

  it('rejects an extra unused COMMUNITY_1_2 for a one-location solution', () => {
    const result = resolveFromVerifiedNeighbors({
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.98, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.97, regionId: PORT_ALDIN }),
      ],
      queryPlaceholders: {
        COMMUNITY_1_1: { regionId: HIGHCRAG },
        COMMUNITY_1_2: { regionId: 'community-extra' },
      },
      allowlist: {
        currentRegionIds: new Set([HIGHCRAG, 'community-extra']),
        replyItems: [],
        defaultRegionId: null,
      },
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toContain('UNUSED_LOC');
  });

  it('treats semantic-equivalent claims with another order as exactMatch', () => {
    const left = [claim(HIGHCRAG), claim(HIGHCRAG, ThreatAction.UPDATE)];
    left[1].index = 1;
    left[1].threatType = ThreatType.FLOOD;
    const right = [...left].reverse();
    const comparison = compareResolvedClaims({
      candidate: left,
      reference: right,
      candidatePlaceholders: QUERY_MAP,
      referencePlaceholders: QUERY_MAP,
    });
    expect(comparison.exactMatch).toBe(true);
  });

  it('treats an END of another region as a false END', () => {
    const candidate = [claim(HIGHCRAG, ThreatAction.END)];
    const reference = [claim(PORT_ALDIN, ThreatAction.END)];
    expect(
      falseEndMismatches({
        candidate,
        reference,
      }),
    ).toBe(true);
  });

  it('flags unresolved fragments for both branches', () => {
    expect(unresolvedLocationBlockers({ unresolvedMentionCount: 1 })).toEqual([
      'UNRESOLVED_FRAGMENTS',
    ]);
    expect(
      unresolvedLocationBlockers({
        unresolvedMentionCount: 0,
        unresolvedPlaceholders: true,
      }),
    ).toEqual(['UNRESOLVED_FRAGMENTS']);
    expect(unresolvedLocationBlockers({ unresolvedMentionCount: 0 })).toEqual(
      [],
    );
  });

  it('marks a missing actionable target only without placeholders and default region', () => {
    expect(
      actionableTargetMissing({
        locationPlaceholders: {},
        defaultRegionId: null,
      }),
    ).toBe(true);
    expect(
      actionableTargetMissing({
        locationPlaceholders: {},
        defaultRegionId: 'region-default',
      }),
    ).toBe(false);
    expect(
      actionableTargetMissing({
        locationPlaceholders: QUERY_MAP,
        defaultRegionId: null,
      }),
    ).toBe(false);
  });

  it('lists KIND mismatch when claims differ', () => {
    const info = claim(HIGHCRAG);
    info.kind = SignalKind.INFO;
    info.threatType = null;
    const comparison = compareResolvedClaims({
      candidate: [claim(HIGHCRAG)],
      reference: [info],
      candidatePlaceholders: QUERY_MAP,
      referencePlaceholders: QUERY_MAP,
    });
    expect(comparison.exactMatch).toBe(false);
    expect(comparison.mismatchReasons).toContain(RagMismatchReason.KIND);
  });

  it('rebuilds mention text and evidence from the current query, not the donor', () => {
    const donor = hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN });
    (donor.resolvedClaims as ResolvedClaim[])[0].evidenceText =
      'DONOR_LEAK storm cell';
    (donor.resolvedClaims as ResolvedClaim[])[0].locationMention = {
      text: 'COMMUNITY_1_1',
      start: 100,
      end: 105,
      role: LocationMentionRole.TARGET,
    };
    const result = resolveFromVerifiedNeighbors({
      hits: [donor, donor, donor],
      queryPlaceholders: {
        COMMUNITY_1_1: {
          regionId: HIGHCRAG,
          mentionText: 'highcrag',
          start: 22,
          end: 30,
          provenance: ClaimLocationSource.CURRENT,
        },
      },
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
      currentMessageText: 'changed course toward highcrag',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims[0]?.locationMention.text).toBe('highcrag');
      expect(result.claims[0]?.locationMention.start).toBe(22);
      expect(result.claims[0]?.locationMention.end).toBe(30);
      expect(result.claims[0]?.evidenceText).toBe(
        'changed course toward highcrag',
      );
      expect(JSON.stringify(result.claims)).not.toContain('DONOR_LEAK');
      expect(JSON.stringify(result.claims)).not.toContain('COMMUNITY_1_1');
      expect(result.claims[0]?.reasoningSummary).toContain('LOCAL_RAG');
    }
  });

  it('rejects REROUTE/CONTINUATION when the donor omits contextRawMessageId', () => {
    const donor = hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN });
    (donor.claimSkeleton as ClaimSkeletonItem[])[0].contextRelation =
      ClaimContextRelation.REROUTE;
    (donor.resolvedClaims as ResolvedClaim[])[0].contextRelation =
      ClaimContextRelation.REROUTE;
    (donor.resolvedClaims as ResolvedClaim[])[0].replyDepth = 1;
    (donor.resolvedClaims as ResolvedClaim[])[0].contextRawMessageId = null;
    const result = resolveFromVerifiedNeighbors({
      hits: [donor, donor, donor],
      queryPlaceholders: QUERY_MAP,
      allowlist: {
        currentRegionIds: new Set([HIGHCRAG]),
        replyItems: [
          {
            rawMessageId: '22222222-2222-4222-8222-222222222222',
            depth: 1,
            regionIds: new Set([PORT_ALDIN]),
          },
        ],
        defaultRegionId: null,
      },
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toContain('SOURCE_MISMATCH');
  });

  it('accepts CONTINUATION when Port Aldin appears in both current and parent as one placeholder', () => {
    const parentId = '22222222-2222-4222-8222-222222222222';
    const donorParent = '11111111-1111-4111-8111-111111111111';
    const current = 'Still heading to Port Aldin';
    const parent = 'Storm cell heading to Port Aldin';
    const canonicalizer = new RagTextCanonicalizer();
    const query = canonicalizer.canonicalizeContext({
      currentText: current,
      currentMentions: [
        {
          start: current.indexOf('Port Aldin'),
          end: current.indexOf('Port Aldin') + 'Port Aldin'.length,
          text: 'Port Aldin',
          regionId: PORT_ALDIN,
          geo: inStateGeo('state-southport'),
        },
      ],
      currentRawMessageId: 'raw-child',
      replies: [
        {
          text: parent,
          mentions: [
            {
              start: parent.indexOf('Port Aldin'),
              end: parent.indexOf('Port Aldin') + 'Port Aldin'.length,
              text: 'Port Aldin',
              regionId: PORT_ALDIN,
              geo: inStateGeo('state-southport'),
            },
          ],
          rawMessageId: parentId,
          depth: 1,
        },
      ],
    });
    const donor = hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN });
    (donor.claimSkeleton as ClaimSkeletonItem[])[0].contextRelation =
      ClaimContextRelation.CONTINUATION;
    (donor.claimSkeleton as ClaimSkeletonItem[])[0].contextRawMessageId =
      donorParent;
    (donor.claimSkeleton as ClaimSkeletonItem[])[0].replyDepth = 1;
    (donor.resolvedClaims as ResolvedClaim[])[0].contextRelation =
      ClaimContextRelation.CONTINUATION;
    (donor.resolvedClaims as ResolvedClaim[])[0].contextRawMessageId =
      donorParent;
    (donor.resolvedClaims as ResolvedClaim[])[0].replyDepth = 1;
    (donor.claimSkeleton as ClaimSkeletonItem[])[0].locationPlaceholder =
      'COMMUNITY_1_1';
    donor.locationPlaceholders = {
      COMMUNITY_1_1: {
        regionId: PORT_ALDIN,
        provenance: ClaimLocationSource.CURRENT,
        mentionText: 'Port Aldin',
        start: 17,
        end: 27,
        occurrences: [
          {
            mentionText: 'Port Aldin',
            start: 17,
            end: 27,
            provenance: ClaimLocationSource.CURRENT,
            rawMessageId: 'donor-child',
            replyDepth: null,
          },
          {
            mentionText: 'Port Aldin',
            start: 22,
            end: 32,
            provenance: ClaimLocationSource.REPLY,
            rawMessageId: donorParent,
            replyDepth: 1,
          },
        ],
      },
    };
    const result = resolveFromVerifiedNeighbors({
      hits: [donor, donor, donor],
      queryPlaceholders: query.locationPlaceholders,
      allowlist: {
        currentRegionIds: new Set([PORT_ALDIN]),
        replyItems: [
          {
            rawMessageId: parentId,
            depth: 1,
            regionIds: new Set([PORT_ALDIN]),
          },
        ],
        defaultRegionId: null,
      },
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
      currentMessageText: current,
      currentRawMessageId: 'raw-child',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims[0]?.locationMention.text).toBe('Port Aldin');
      expect(result.claims[0]?.locationMention.start).toBe(
        current.indexOf('Port Aldin'),
      );
      expect(result.claims[0]?.contextRawMessageId).toBe(parentId);
      expect(result.claims[0]?.location.communityId).toBe(PORT_ALDIN);
    }
  });

  it('rejects WEST donor vs EAST current as MOVEMENT_DIRECTION_CONFLICT', () => {
    const donor = hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN });
    (donor.claimSkeleton as ClaimSkeletonItem[])[0].movementDirection =
      MovementDirection.WEST;
    (donor.resolvedClaims as ResolvedClaim[])[0].movementDirection =
      MovementDirection.WEST;
    const hint = claim(HIGHCRAG);
    hint.movementDirection = MovementDirection.EAST;
    const result = resolveFromVerifiedNeighbors({
      hits: [donor, donor, donor],
      queryPlaceholders: QUERY_MAP,
      allowlist: allowlist(),
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      conflictingMargin: 0.02,
      deterministicHints: [hint],
    });
    expect(result.ok).toBe(false);
    expect(result.claims).toEqual([]);
    expect(failureReasons(result)).toContain('MOVEMENT_DIRECTION_CONFLICT');
  });
});

describe('skeleton agreement among neighbours above the threshold', () => {
  const gate = {
    queryPlaceholders: QUERY_MAP,
    similarityThreshold: 0.95,
    minVerifiedNeighbors: 3,
    minSkeletonAgreement: 1,
    conflictingMargin: 0.02,
  };

  it('accepts three agreeing relevant neighbours even when the Top-5 tail is below the threshold', () => {
    const result = resolveFromVerifiedNeighbors({
      ...gate,
      allowlist: allowlist(),
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.98, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.97, regionId: PORT_ALDIN }),
        hit({ id: 'd', score: 0.93, regionId: PORT_ALDIN }),
        hit({ id: 'e', score: 0.92, regionId: PORT_ALDIN }),
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.consensusCount).toBe(3);
    expect(result.neighbourCount).toBe(5);
  });

  it('ignores a different skeleton far below the threshold', () => {
    const result = resolveFromVerifiedNeighbors({
      ...gate,
      allowlist: allowlist(),
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.98, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.97, regionId: PORT_ALDIN }),
        hit({
          id: 'x',
          score: 0.8,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a disagreeing relevant neighbour: agreement is 3/4', () => {
    const result = resolveFromVerifiedNeighbors({
      ...gate,
      allowlist: allowlist(),
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.99, regionId: PORT_ALDIN }),
        hit({
          id: 'x',
          score: 0.955,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
      ],
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toContain('SKELETON_DISAGREEMENT');
    expect(failureReasons(result)).not.toContain(
      'INSUFFICIENT_VERIFIED_NEIGHBORS',
    );
  });

  it('keeps the close conflicting skeleton check for a neighbour just below the threshold', () => {
    const result = resolveFromVerifiedNeighbors({
      ...gate,
      allowlist: allowlist(),
      hits: [
        hit({ id: 'a', score: 0.97, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.96, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.955, regionId: PORT_ALDIN }),
        hit({
          id: 'x',
          score: 0.945,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
      ],
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toEqual(['CONFLICTING_SKELETON']);
  });

  it('takes the consensus among relevant neighbours, not from the larger weak tail', () => {
    const result = resolveFromVerifiedNeighbors({
      ...gate,
      minVerifiedNeighbors: 2,
      allowlist: allowlist(),
      hits: [
        hit({ id: 'a', score: 0.99, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.98, regionId: PORT_ALDIN }),
        hit({
          id: 'x',
          score: 0.9,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
        hit({
          id: 'y',
          score: 0.89,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
        hit({
          id: 'z',
          score: 0.88,
          regionId: PORT_ALDIN,
          action: ThreatAction.END,
        }),
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.claims[0]?.action).toBe(ThreatAction.START);
    }
  });

  it('reports zero agreement when no neighbour reaches the threshold', () => {
    const result = resolveFromVerifiedNeighbors({
      ...gate,
      allowlist: allowlist(),
      hits: [
        hit({ id: 'a', score: 0.94, regionId: PORT_ALDIN }),
        hit({ id: 'b', score: 0.93, regionId: PORT_ALDIN }),
        hit({ id: 'c', score: 0.92, regionId: PORT_ALDIN }),
      ],
    });
    expect(result.ok).toBe(false);
    expect(failureReasons(result)).toEqual(
      expect.arrayContaining([
        'BELOW_SIMILARITY_THRESHOLD',
        'INSUFFICIENT_VERIFIED_NEIGHBORS',
        'SKELETON_DISAGREEMENT',
      ]),
    );
    expect(result.consensusCount).toBe(0);
  });
});
