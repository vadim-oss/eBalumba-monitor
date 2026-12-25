import {
  MessageClass,
  MessageDecision,
  RagMismatchReason,
  RagShadowGateDecision,
  SignalKind,
  isMessageClass,
  isMessageDecision,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type {
  LocalResolutionDecision,
  LocalResolutionQuery,
} from '../local-resolution-core';
import { mostSpecificClaimLocation } from '../claim-skeleton';
import {
  compareResolvedClaims,
  falseEndMismatches,
} from '../rag-claim-comparison';
import {
  accumulateNicknameFamilyEval,
  emptyNicknameFamilyEvalSlice,
} from './golden-families';
import { pushScore, round } from './eval-dataset';
import type { LabeledDatasetRow } from './labeled-dataset';

/** The parts of a gate decision a golden row is scored on. */
export type ScoredDecision = Pick<
  LocalResolutionDecision,
  'decision' | 'claims' | 'reasons' | 'neighbors' | 'integrity' | 'messageClass'
>;

/** One line per golden row: ids, decision, scores and reasons; no claims or text. */
export interface EvalDetail {
  id: string;
  referenceDecision: MessageDecision | null;
  referenceClass: MessageClass | null;
  decision: RagShadowGateDecision;
  messageClass: string | null;
  correct: boolean;
  /** Raw retrieval scores: the first topK candidates before integrity filtering. */
  topScores: number[];
  /** Scores of the Top-K valid neighbours passed to consensus. */
  resolutionTopScores: number[];
  reasons: string[];
  /** Neighbours the integrity filter removed for this query (counts only). */
  integrity: { filtered: number; windowExhausted: boolean };
}

export type TopScores = Record<'top1' | 'top3' | 'top5', number[]>;

/** Golden rows per slice value: how many, how many the gate accepted, how many were right. */
export interface SliceStats {
  total: number;
  accepted: number;
  exact: number;
}

/** Dimensions the report slices golden rows by (values from the reference claims). */
const EVAL_SLICE_DIMENSIONS = [
  'action',
  'kind',
  'threatType',
  'scope',
  'locationSource',
  'reply',
] as const;
export type EvalSliceDimension = (typeof EVAL_SLICE_DIMENSIONS)[number];
export type EvalSliceGroups = Record<
  EvalSliceDimension,
  Record<string, SliceStats>
>;

/** Integrity filtering of retrieved neighbours, summed over golden queries. */
export interface EvalIntegritySummary {
  candidateLimit: number;
  neighboursChecked: number;
  neighboursFiltered: number;
  reasonCounts: Record<string, number>;
  queriesWithFilteredNeighbours: number;
  windowExhaustedCount: number;
}

interface GoldenReference {
  claims: ResolvedClaim[];
  decision: MessageDecision | null;
  messageClass: MessageClass | null;
}

interface GoldenVerdict {
  correct: boolean;
  exactMatch: boolean;
}

function emptyTopScores(): TopScores {
  return { top1: [], top3: [], top5: [] };
}

function pushTopScores(target: TopScores, scores: number[]): void {
  pushScore(target.top1, scores[0]);
  pushScore(target.top3, scores[2]);
  pushScore(target.top5, scores[4]);
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function goldenReference(item: LabeledDatasetRow): GoldenReference {
  return {
    claims: item.resolvedClaims ?? [],
    decision: isMessageDecision(item.messageDecision)
      ? item.messageDecision
      : null,
    messageClass: isMessageClass(item.messageClass) ? item.messageClass : null,
  };
}

/**
 * Running totals of a golden evaluation: decisions, correctness, claim
 * mismatches, slices, similarity distributions and per-row details.
 */
export class GoldenEvalMetrics {
  readonly mismatchCounts = Object.fromEntries(
    Object.values(RagMismatchReason).map((reason) => [reason, 0]),
  ) as Record<RagMismatchReason, number>;
  /** Per-dimension slices; a row counts once per distinct value of its claims. */
  readonly sliceGroups: EvalSliceGroups = Object.fromEntries(
    EVAL_SLICE_DIMENSIONS.map((dimension) => [dimension, {}]),
  ) as EvalSliceGroups;
  readonly gateRejectionReasons: Record<string, number> = {};
  readonly integrity: EvalIntegritySummary;
  readonly decisionCounts: Record<string, number> = {};
  /**
   * Raw retrieval similarity: the first topK candidates before integrity
   * filtering.
   */
  readonly topScores = emptyTopScores();
  /** Post-integrity similarity: the Top-K valid neighbours the consensus used. */
  readonly resolutionScores = emptyTopScores();
  readonly details: EvalDetail[] = [];
  readonly familySlices = emptyNicknameFamilyEvalSlice();
  correct = 0;
  actionableAccepted = 0;
  nonActionableAccepted = 0;
  nonActionableCorrect = 0;
  nonActionableClassMismatch = 0;
  missedActionable = 0;
  falseEnd = 0;
  contextDrift = 0;

  constructor(candidateLimit: number) {
    this.integrity = {
      candidateLimit,
      neighboursChecked: 0,
      neighboursFiltered: 0,
      reasonCounts: {},
      queriesWithFilteredNeighbours: 0,
      windowExhaustedCount: 0,
    };
  }

  get accepted(): number {
    return this.actionableAccepted + this.nonActionableAccepted;
  }

  /**
   * Records one golden row. `rawScores` are the first topK retrieval scores
   * before integrity filtering.
   */
  record(
    item: LabeledDatasetRow,
    query: LocalResolutionQuery,
    rawScores: number[],
    decided: ScoredDecision,
  ): void {
    pushTopScores(this.topScores, rawScores);
    const resolutionTopScores = decided.neighbors.map(
      (neighbor) => neighbor.score,
    );
    pushTopScores(this.resolutionScores, resolutionTopScores);
    this.recordIntegrity(decided.integrity);
    increment(this.decisionCounts, decided.decision);
    const reference = goldenReference(item);
    const verdict = this.recordDecision(query, decided, reference);
    if (verdict.correct) {
      this.correct += 1;
    }
    this.recordSliceGroups(item, reference.claims, {
      accepted:
        decided.decision !== RagShadowGateDecision.REJECTED &&
        decided.decision !== RagShadowGateDecision.UNAVAILABLE,
      exact: verdict.correct,
    });
    accumulateNicknameFamilyEval(this.familySlices, item, {
      accepted: decided.decision === RagShadowGateDecision.ACCEPTED_ACTIONABLE,
      hasThreatClaims: decided.claims.some(
        (claim) => claim.kind === SignalKind.THREAT,
      ),
    });
    this.details.push({
      id: item.id,
      referenceDecision: reference.decision,
      referenceClass: reference.messageClass,
      decision: decided.decision,
      messageClass: decided.messageClass,
      correct: verdict.correct,
      topScores: rawScores.map((score) => round(score)),
      resolutionTopScores: resolutionTopScores.map((score) => round(score)),
      reasons: decided.reasons,
      integrity: {
        filtered: decided.integrity.filtered,
        windowExhausted: decided.integrity.windowExhausted,
      },
    });
  }

  private recordIntegrity(
    integrity: LocalResolutionDecision['integrity'],
  ): void {
    this.integrity.neighboursChecked += integrity.checked;
    this.integrity.neighboursFiltered += integrity.filtered;
    for (const [reason, count] of Object.entries(integrity.reasonCounts)) {
      this.integrity.reasonCounts[reason] =
        (this.integrity.reasonCounts[reason] ?? 0) + count;
    }
    if (integrity.filtered > 0) {
      this.integrity.queriesWithFilteredNeighbours += 1;
    }
    if (integrity.windowExhausted) {
      this.integrity.windowExhaustedCount += 1;
    }
  }

  private recordDecision(
    query: LocalResolutionQuery,
    decided: ScoredDecision,
    reference: GoldenReference,
  ): GoldenVerdict {
    if (decided.decision === RagShadowGateDecision.ACCEPTED_ACTIONABLE) {
      return this.recordActionable(query, decided, reference);
    }
    if (decided.decision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE) {
      return this.recordNonActionable(decided, reference);
    }
    for (const reason of decided.reasons) {
      increment(this.gateRejectionReasons, reason);
    }
    return { correct: false, exactMatch: false };
  }

  private recordActionable(
    query: LocalResolutionQuery,
    decided: ScoredDecision,
    reference: GoldenReference,
  ): GoldenVerdict {
    this.actionableAccepted += 1;
    const placeholders = query.locationPlaceholders;
    const pair = {
      candidate: decided.claims,
      reference: reference.claims,
      candidatePlaceholders: placeholders,
      referencePlaceholders: placeholders,
    };
    const comparison = compareResolvedClaims(pair);
    // Claim mismatches are counted only for accepted actionable candidates.
    for (const reason of comparison.mismatchReasons) {
      this.mismatchCounts[reason] += 1;
    }
    if (falseEndMismatches(pair)) {
      this.falseEnd += 1;
    }
    return {
      exactMatch: comparison.exactMatch,
      correct:
        comparison.exactMatch &&
        reference.decision === MessageDecision.ACTIONABLE,
    };
  }

  private recordNonActionable(
    decided: ScoredDecision,
    reference: GoldenReference,
  ): GoldenVerdict {
    this.nonActionableAccepted += 1;
    const correct = reference.decision === MessageDecision.NON_ACTIONABLE;
    if (correct) {
      this.nonActionableCorrect += 1;
      if (decided.messageClass !== reference.messageClass) {
        this.nonActionableClassMismatch += 1;
      }
    }
    if (reference.decision === MessageDecision.ACTIONABLE) {
      this.missedActionable += 1;
    }
    return { correct, exactMatch: correct };
  }

  private recordSliceGroups(
    item: LabeledDatasetRow,
    reference: ResolvedClaim[],
    outcome: { accepted: boolean; exact: boolean },
  ): void {
    const values = sliceValues(item, reference);
    for (const dimension of EVAL_SLICE_DIMENSIONS) {
      const group = this.sliceGroups[dimension];
      for (const value of values[dimension]) {
        const stats = (group[value] ??= { total: 0, accepted: 0, exact: 0 });
        stats.total += 1;
        stats.accepted += outcome.accepted ? 1 : 0;
        stats.exact += outcome.exact ? 1 : 0;
      }
    }
  }
}

/** Distinct slice values of a golden row; a row without claims is `NONE`. */
function sliceValues(
  item: LabeledDatasetRow,
  claims: ResolvedClaim[],
): Record<EvalSliceDimension, string[]> {
  const distinct = (
    pick: (claim: ResolvedClaim) => string | null | undefined,
  ): string[] =>
    claims.length === 0
      ? ['NONE']
      : [...new Set(claims.map((claim) => pick(claim) ?? 'NONE'))];
  const isReply =
    (item.replyContextChain ?? []).length > 0 ||
    typeof item.replyToExternalMessageId === 'string';
  return {
    action: distinct((claim) => claim.action),
    kind: distinct((claim) => claim.kind),
    threatType: distinct((claim) => claim.threatType),
    scope: distinct((claim) => mostSpecificClaimLocation(claim).scopeType),
    locationSource: distinct((claim) => claim.locationSource),
    reply: [isReply ? 'REPLY' : 'STANDALONE'],
  };
}
