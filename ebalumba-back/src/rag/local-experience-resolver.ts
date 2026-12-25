import { unique } from './rag-snapshot-fields';
import { ClaimLocationSource } from '../common/enums';
import { ResolvedClaimSchema } from '../ai/schemas/resolved-claim.schema';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import { geoParentCoverage } from './geo-coverage';
import {
  asSkeleton,
  consensusGate,
  groupHits,
  largestGroup,
} from './verified-consensus';
import type { LocationAllowlist } from './claim-transfer/claim-transfer.strategy';
import { claimTransferStrategyFor } from './claim-transfer/claim-transfer-strategies';
import {
  buildLocalClaim,
  type LocalClaimResult,
} from './claim-transfer/local-claim.builder';
import { DEFAULT_SOURCE_WEIGHT } from '../processing/claims/claim-confidence';

export type {
  LocationAllowlist,
  ReplyAllowlistItem,
} from './claim-transfer/claim-transfer.strategy';

export interface ResolverSuccess {
  ok: true;
  claims: ResolvedClaim[];
  consensusKey: string;
  consensusCount: number;
  neighbourCount: number;
  minConsensusScore: number;
  conflictingSkeletonMargin: number | null;
  skeletonGroups: Array<{ key: string; count: number; scores: number[] }>;
}

export interface ResolverFailure {
  ok: false;
  reasons: string[];
  claims: ResolvedClaim[];
  consensusKey: string | null;
  consensusCount: number;
  neighbourCount: number;
  minConsensusScore: number | null;
  conflictingSkeletonMargin: number | null;
  skeletonGroups: Array<{ key: string; count: number; scores: number[] }>;
}

export type ResolverResult = ResolverSuccess | ResolverFailure;

export interface ResolverInput {
  hits: VerifiedExperienceHit[];
  queryPlaceholders: LocationPlaceholderMapping;
  allowlist: LocationAllowlist;
  similarityThreshold: number;
  minVerifiedNeighbors: number;
  minSkeletonAgreement: number;
  conflictingMargin: number;
  currentMessageText?: string;
  currentRawMessageId?: string | null;
  deterministicHints?: ResolvedClaim[];
  mentionedModels?: string[];
  sourceWeight?: number;
  /**
   * Integrity-valid, version-compatible hits of the whole candidate window
   * (score order) that may veto a geo parent; defaults to `hits`. Consensus,
   * agreement and the conflicting-skeleton gate never use them.
   */
  geoConflictCandidates?: VerifiedExperienceHit[];
}

/**
 * Local resolution from verified neighbours: a consensus gate over the
 * neighbours' claim skeletons, then the claims of the best consensus donor
 * transferred onto the current message (`transferClaims`). Any gate or
 * transfer reason fails the whole resolution.
 */
export function resolveFromVerifiedNeighbors(
  input: ResolverInput,
): ResolverResult {
  const groups = groupHits(input.hits);
  const skeletonGroups = groups.map((group) => ({
    key: group.key,
    count: group.hits.length,
    scores: group.hits.map((hit) => hit.score),
  }));
  // Only neighbours above the similarity threshold vote: Top-K always returns
  // K hits, and the weak tail must not decide (or veto) the consensus.
  const relevant = input.hits.filter(
    (hit) => hit.score >= input.similarityThreshold,
  );
  // Without relevant neighbours the best overall group is kept for diagnostics
  // only; the gate still fails below.
  const consensus = largestGroup(groupHits(relevant)) ?? largestGroup(groups);
  if (!consensus) {
    return fail(['INSUFFICIENT_VERIFIED_NEIGHBORS'], skeletonGroups);
  }
  const gate = consensusGate(input, relevant, consensus.key);
  const stats = {
    consensusKey: consensus.key,
    consensusCount: gate.agreeing.length,
    neighbourCount: input.hits.length,
    minConsensusScore: gate.minConsensus,
    conflictingSkeletonMargin: gate.margin,
  };
  const donor = gate.agreeing[0] ?? consensus.hits[0];
  if (!donor) {
    const reasons =
      gate.reasons.length > 0
        ? gate.reasons
        : ['INSUFFICIENT_VERIFIED_NEIGHBORS'];
    return fail(reasons, skeletonGroups, stats);
  }
  const transferred = transferClaims(
    transferInput(input, donor, gate.agreeing, gate.minConsensus),
  );
  const reasons = [...gate.reasons, ...transferred.reasons];
  if (reasons.length > 0 || !transferred.ok) {
    return fail(reasons, skeletonGroups, stats);
  }
  return {
    ok: true,
    claims: transferred.claims,
    ...stats,
    minConsensusScore: gate.minConsensus ?? 0,
    skeletonGroups,
  };
}

function transferInput(
  input: ResolverInput,
  donor: VerifiedExperienceHit,
  agreeing: VerifiedExperienceHit[],
  minConsensus: number | null,
): TransferInput {
  return {
    donor,
    neighbors: agreeing,
    queryPlaceholders: input.queryPlaceholders,
    allowlist: input.allowlist,
    currentMessageText: input.currentMessageText ?? '',
    currentRawMessageId: input.currentRawMessageId ?? null,
    deterministicHints: input.deterministicHints ?? [],
    mentionedModels: input.mentionedModels ?? [],
    sourceWeight: input.sourceWeight ?? DEFAULT_SOURCE_WEIGHT,
    minConsensusScore: minConsensus ?? 0,
    // Neighbours close enough to veto a parent: the same floor as the
    // conflicting-skeleton check, over the integrity-filtered hits.
    conflictCandidates:
      minConsensus == null
        ? []
        : (input.geoConflictCandidates ?? input.hits).filter(
            (hit) => hit.score >= minConsensus - input.conflictingMargin,
          ),
  };
}

interface TransferInput {
  donor: VerifiedExperienceHit;
  neighbors: VerifiedExperienceHit[];
  queryPlaceholders: LocationPlaceholderMapping;
  allowlist: LocationAllowlist;
  currentMessageText: string;
  currentRawMessageId: string | null;
  deterministicHints: ResolvedClaim[];
  mentionedModels: string[];
  sourceWeight: number;
  minConsensusScore: number;
  conflictCandidates: VerifiedExperienceHit[];
}

/**
 * Maps every item of the donor's skeleton onto the current message with the
 * `ClaimTransferStrategy` of its location source. The transfer succeeds only
 * when every item maps, every query placeholder is used (or covered by a
 * used descendant) and no item uses a placeholder the query lacks.
 */
function transferClaims(input: TransferInput): {
  ok: boolean;
  claims: ResolvedClaim[];
  reasons: string[];
} {
  const skeleton = asSkeleton(input.donor.claimSkeleton);
  if (skeleton.length === 0) {
    return { ok: false, claims: [], reasons: ['SKELETON_DISAGREEMENT'] };
  }
  const donorClaims = Array.isArray(input.donor.resolvedClaims)
    ? (input.donor.resolvedClaims as ResolvedClaim[])
    : [];
  const neighbourMap = asMapping(input.donor.locationPlaceholders);
  const reasons: string[] = [];
  const claims: ResolvedClaim[] = [];
  const usedPlaceholders = new Set<string>();
  const currentTargets = new Set<string>();
  const usedOccurrences = new Map<string, number>();
  for (const [index, item] of skeleton.entries()) {
    const mapped = transferItem(input, {
      index,
      item,
      donorClaim: donorClaims[index],
      neighbourMap,
      usedOccurrences,
    });
    if (!mapped.ok) {
      reasons.push(...mapped.reasons);
      continue;
    }
    if (mapped.placeholder) {
      usedPlaceholders.add(mapped.placeholder);
      if (item.locationSource === ClaimLocationSource.CURRENT) {
        currentTargets.add(mapped.placeholder);
      }
    }
    const parsed = ResolvedClaimSchema.safeParse(mapped.claim);
    if (!parsed.success) {
      reasons.push('ZOD_VALIDATION');
      continue;
    }
    claims.push(parsed.data);
  }
  reasons.push(
    ...placeholderUsageReasons(input, usedPlaceholders, currentTargets),
  );
  if (reasons.length > 0) {
    return { ok: false, claims: [], reasons: unique(reasons) };
  }
  if (claims.length !== skeleton.length) {
    return { ok: false, claims: [], reasons: ['PARTIAL_CLAIMS'] };
  }
  return { ok: true, claims, reasons: [] };
}

/** Strategy selection: one `ClaimTransferStrategy` per location source. */
function transferItem(
  input: TransferInput,
  item: {
    index: number;
    item: ClaimSkeletonItem;
    donorClaim: ResolvedClaim | undefined;
    neighbourMap: LocationPlaceholderMapping;
    usedOccurrences: Map<string, number>;
  },
): LocalClaimResult {
  const strategy = claimTransferStrategyFor(item.item.locationSource);
  if (!strategy) {
    return { ok: false, reasons: ['SOURCE_MISMATCH'] };
  }
  return buildLocalClaim(strategy, {
    ...item,
    queryMap: input.queryPlaceholders,
    allowlist: input.allowlist,
    currentMessageText: input.currentMessageText,
    currentRawMessageId: input.currentRawMessageId,
    deterministicHints: input.deterministicHints,
    mentionedModels: input.mentionedModels,
    sourceWeight: input.sourceWeight,
    minConsensusScore: input.minConsensusScore,
    neighbors: input.neighbors,
  });
}

/**
 * UNUSED_LOC for each query placeholder no claim used, except a proven
 * parent covered by a used descendant under strict VERIFIED consensus;
 * EXTRA_LOC for a used placeholder the query does not have.
 */
function placeholderUsageReasons(
  input: TransferInput,
  usedPlaceholders: Set<string>,
  currentTargets: Set<string>,
): string[] {
  const reasons: string[] = [];
  const unusedKeys = Object.keys(input.queryPlaceholders).filter(
    (key) => !usedPlaceholders.has(key),
  );
  const coverage = geoParentCoverage({
    queryPlaceholders: input.queryPlaceholders,
    unusedKeys,
    currentTargets,
    consensus: input.neighbors,
    conflictCandidates: input.conflictCandidates,
  });
  for (const key of unusedKeys) {
    if (!coverage.covered.has(key)) {
      reasons.push('UNUSED_LOC');
    }
  }
  reasons.push(...coverage.reasons);
  for (const used of usedPlaceholders) {
    if (!input.queryPlaceholders[used]) {
      reasons.push('EXTRA_LOC');
    }
  }
  return reasons;
}

function asMapping(value: unknown): LocationPlaceholderMapping {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as LocationPlaceholderMapping;
  }
  return {};
}

function fail(
  reasons: string[],
  skeletonGroups: ResolverFailure['skeletonGroups'],
  extra: Partial<ResolverFailure> = {},
): ResolverFailure {
  return {
    ok: false,
    reasons: unique(reasons),
    claims: extra.claims ?? [],
    consensusKey: extra.consensusKey ?? null,
    consensusCount: extra.consensusCount ?? 0,
    neighbourCount: extra.neighbourCount ?? 0,
    minConsensusScore: extra.minConsensusScore ?? null,
    conflictingSkeletonMargin: extra.conflictingSkeletonMargin ?? null,
    skeletonGroups,
  };
}
