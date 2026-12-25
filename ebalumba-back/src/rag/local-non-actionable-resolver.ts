import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
  isMessageDecision,
} from '../common/enums';
import { isNegativeMessageClass } from './dataset/message-level-label';
import type { VerifiedExperienceHit } from './verified-experience-hit';

export interface NonActionableResolverSuccess {
  ok: true;
  messageClass: MessageClass;
  neighbourCount: number;
  distinctSourceCount: number;
}

export interface NonActionableResolverFailure {
  ok: false;
  reasons: string[];
}

export type NonActionableResolverResult =
  NonActionableResolverSuccess | NonActionableResolverFailure;

/** Hit provenance carries the quality status as a plain string. */
const VERIFIED_STATUS: string = RagQualityStatus.VERIFIED;

/**
 * Auto-ignore from VERIFIED NON_ACTIONABLE neighbours. The class agreement
 * is a share: the most frequent message class among the qualifying
 * neighbours must hold at least `minClassAgreement` of them (1 requires them
 * all to agree) and must be the only class with that count.
 */
export function resolveNonActionableFromVerifiedNeighbors(input: {
  hits: VerifiedExperienceHit[];
  ignoreSimilarityThreshold: number;
  conflictSimilarityThreshold: number;
  minVerifiedNeighbors: number;
  minClassAgreement: number;
}): NonActionableResolverResult {
  const verified = input.hits.filter(
    (hit) => hit.provenance.qualityStatus === VERIFIED_STATUS,
  );
  const actionableConflict = input.hits.find(
    (hit) =>
      hit.score >= input.conflictSimilarityThreshold && isActionableHit(hit),
  );
  if (actionableConflict) {
    return fail(['CONFLICTING_ACTIONABLE']);
  }
  const negatives = verified.filter(
    (hit) =>
      hit.score >= input.ignoreSimilarityThreshold && isNonActionableHit(hit),
  );
  if (negatives.length < input.minVerifiedNeighbors) {
    return fail(['INSUFFICIENT_VERIFIED_NEIGHBORS']);
  }
  const classCounts = new Map<MessageClass, number>();
  for (const hit of negatives) {
    // A NON_ACTIONABLE experience cannot carry an actionable or undecided
    // class (runtime reconciliation never stores one); such a label is not
    // trusted.
    if (!isNegativeMessageClass(hit.messageClass)) {
      return fail(['CLASS_DISAGREEMENT']);
    }
    classCounts.set(
      hit.messageClass,
      (classCounts.get(hit.messageClass) ?? 0) + 1,
    );
  }
  const ranked = [...classCounts.entries()].sort(
    (left, right) => right[1] - left[1],
  );
  const winner = ranked[0];
  const runnerUp = ranked[1];
  if (
    !winner ||
    winner[1] / negatives.length < input.minClassAgreement ||
    (runnerUp !== undefined && runnerUp[1] === winner[1])
  ) {
    return fail(['CLASS_DISAGREEMENT']);
  }
  if (negatives.some((hit) => hasActionableClaims(hit))) {
    return fail(['ACTIONABLE_CLAIMS_PRESENT']);
  }
  const distinctSources = new Set(
    negatives.map((hit) => hit.provenance.sourceId),
  );
  if (distinctSources.size < input.minVerifiedNeighbors) {
    return fail(['INSUFFICIENT_INDEPENDENT_SOURCES']);
  }
  return {
    ok: true,
    messageClass: winner[0],
    neighbourCount: negatives.length,
    distinctSourceCount: distinctSources.size,
  };
}

function isActionableHit(hit: VerifiedExperienceHit): boolean {
  if (hit.messageDecision === MessageDecision.ACTIONABLE) {
    return true;
  }
  if (hit.messageDecision === MessageDecision.NON_ACTIONABLE) {
    return false;
  }
  return hasActionableClaims(hit);
}

function isNonActionableHit(hit: VerifiedExperienceHit): boolean {
  if (!isMessageDecision(hit.messageDecision)) {
    return false;
  }
  if (hit.messageDecision !== MessageDecision.NON_ACTIONABLE) {
    return false;
  }
  if (hit.provenance.qualityStatus !== VERIFIED_STATUS) {
    return false;
  }
  return !hasActionableClaims(hit);
}

function hasActionableClaims(hit: VerifiedExperienceHit): boolean {
  const claims = Array.isArray(hit.resolvedClaims) ? hit.resolvedClaims : [];
  if (claims.length > 0) {
    return true;
  }
  return Array.isArray(hit.claimSkeleton) && hit.claimSkeleton.length > 0;
}

function fail(reasons: string[]): NonActionableResolverFailure {
  return { ok: false, reasons };
}
