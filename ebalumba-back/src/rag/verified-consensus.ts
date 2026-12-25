import { claimSkeletonKey, type ClaimSkeletonItem } from './claim-skeleton';
import type { VerifiedExperienceHit } from './verified-experience-hit';

export interface ConsensusGateInput {
  /** All neighbours in score order, including the tail below the threshold. */
  hits: VerifiedExperienceHit[];
  minVerifiedNeighbors: number;
  minSkeletonAgreement: number;
  conflictingMargin: number;
}

export interface ConsensusGate {
  /** Relevant neighbours with the consensus skeleton, best first. */
  agreeing: VerifiedExperienceHit[];
  reasons: string[];
  minConsensus: number | null;
  margin: number | null;
}

/**
 * The consensus gate over verified neighbours: neighbours above the
 * similarity threshold vote by claim skeleton, the largest group is the
 * consensus, and it must have enough members, enough agreement and a margin
 * over every other skeleton.
 */
export function consensusGate(
  input: ConsensusGateInput,
  relevant: VerifiedExperienceHit[],
  consensusKey: string,
): ConsensusGate {
  const agreeing = relevant.filter(
    (hit) => skeletonKeyOf(hit) === consensusKey,
  );
  const reasons: string[] = [];
  if (relevant.length === 0) {
    reasons.push('BELOW_SIMILARITY_THRESHOLD');
  }
  if (agreeing.length < input.minVerifiedNeighbors) {
    reasons.push('INSUFFICIENT_VERIFIED_NEIGHBORS');
  }
  const agreement =
    relevant.length === 0 ? 0 : agreeing.length / relevant.length;
  if (agreement < input.minSkeletonAgreement) {
    reasons.push('SKELETON_DISAGREEMENT');
  }
  // Every other skeleton counts here, including the tail below the threshold.
  const minConsensus = minScore(agreeing);
  const maxConflict = maxScore(
    input.hits.filter((hit) => skeletonKeyOf(hit) !== consensusKey),
  );
  if (minConsensus == null) {
    return { agreeing, reasons, minConsensus, margin: null };
  }
  if (maxConflict == null) {
    return { agreeing, reasons, minConsensus, margin: minConsensus };
  }
  if (maxConflict >= minConsensus - input.conflictingMargin) {
    reasons.push('CONFLICTING_SKELETON');
  }
  return {
    agreeing,
    reasons,
    minConsensus,
    margin: minConsensus - maxConflict,
  };
}

export function groupHits(hits: VerifiedExperienceHit[]): Array<{
  key: string;
  hits: VerifiedExperienceHit[];
}> {
  const groups = new Map<string, VerifiedExperienceHit[]>();
  for (const hit of hits) {
    const key = skeletonKeyOf(hit);
    const list = groups.get(key) ?? [];
    list.push(hit);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([key, grouped]) => ({
    key,
    hits: grouped,
  }));
}

/** Largest group; ties keep the group met first (hits arrive best-first). */
export function largestGroup<T extends { hits: VerifiedExperienceHit[] }>(
  groups: T[],
): T | undefined {
  let best: T | undefined;
  for (const group of groups) {
    if (!best || group.hits.length > best.hits.length) {
      best = group;
    }
  }
  return best;
}

function skeletonKeyOf(hit: VerifiedExperienceHit): string {
  return claimSkeletonKey(asSkeleton(hit.claimSkeleton));
}

export function asSkeleton(value: unknown): ClaimSkeletonItem[] {
  return Array.isArray(value) ? (value as ClaimSkeletonItem[]) : [];
}

function minScore(hits: VerifiedExperienceHit[]): number | null {
  if (hits.length === 0) {
    return null;
  }
  return Math.min(...hits.map((hit) => hit.score));
}

function maxScore(hits: VerifiedExperienceHit[]): number | null {
  if (hits.length === 0) {
    return null;
  }
  return Math.max(...hits.map((hit) => hit.score));
}
