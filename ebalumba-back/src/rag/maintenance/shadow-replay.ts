import {
  isRagAcceptedActionable,
  MessageDecision,
  RagShadowGateDecision,
} from '../../common/enums';
import { falseEndMismatches } from '../rag-claim-comparison';
import type { ShadowComputation } from '../rag-shadow-evaluation.service';

/**
 * rag:shadow:replay report: every captured message re-run through live Local
 * RAG against the current corpus, compared with its stored validated claims.
 * Unlike rag:eval (golden holdout, dataset files) this measures the live DB
 * corpus on real traffic; the reference is the pipeline result, not a human
 * label, so it is diagnostics, not an acceptance gate.
 */

export interface ShadowReplayItem {
  understandingRunId: string;
  computation: ShadowComputation;
}

export interface ShadowReplayDetail {
  understandingRunId: string;
  gateDecision: RagShadowGateDecision;
  kind: 'ACTIONABLE_MISMATCH' | 'FALSE_END' | 'NON_ACTIONABLE_WRONG';
  mismatchReasons: string[];
}

export interface ShadowReplaySummary {
  replayed: number;
  failed: number;
  decisions: Record<string, number>;
  acceptedActionable: number;
  actionableExactMatch: number;
  actionableMismatch: number;
  /** Exact matches / accepted actionable; null when nothing was accepted. */
  autoResolvePrecision: number | null;
  falseEndCount: number;
  acceptedNonActionable: number;
  nonActionableCorrect: number;
  /** Auto-ignored although the pipeline found the message actionable. */
  missedActionable: number;
  /** Accepted (actionable or non-actionable) / replayed. */
  coverage: number | null;
  mismatchReasons: Record<string, number>;
  gateRejectionReasons: Record<string, number>;
}

export class ShadowReplayAccumulator {
  private readonly summary: ShadowReplaySummary = {
    replayed: 0,
    failed: 0,
    decisions: {},
    acceptedActionable: 0,
    actionableExactMatch: 0,
    actionableMismatch: 0,
    autoResolvePrecision: null,
    falseEndCount: 0,
    acceptedNonActionable: 0,
    nonActionableCorrect: 0,
    missedActionable: 0,
    coverage: null,
    mismatchReasons: {},
    gateRejectionReasons: {},
  };
  private readonly details: ShadowReplayDetail[] = [];

  constructor(private readonly detailLimit: number) {}

  add(item: ShadowReplayItem): void {
    const { resolved, comparison, referenceClaims, run } = item.computation;
    const summary = this.summary;
    summary.replayed += 1;
    increment(summary.decisions, resolved.decision);
    if (isRagAcceptedActionable(resolved.decision)) {
      summary.acceptedActionable += 1;
      if (comparison.exactMatch === true) {
        summary.actionableExactMatch += 1;
      } else {
        summary.actionableMismatch += 1;
        for (const reason of comparison.mismatchReasons) {
          increment(summary.mismatchReasons, reason);
        }
        this.detail(item, 'ACTIONABLE_MISMATCH', comparison.mismatchReasons);
      }
      if (
        falseEndMismatches({
          candidate: resolved.claims,
          reference: referenceClaims,
        })
      ) {
        summary.falseEndCount += 1;
        this.detail(item, 'FALSE_END', comparison.mismatchReasons);
      }
    } else if (
      resolved.decision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE
    ) {
      summary.acceptedNonActionable += 1;
      if (run?.messageDecision === MessageDecision.NON_ACTIONABLE) {
        summary.nonActionableCorrect += 1;
      } else {
        if (run?.messageDecision === MessageDecision.ACTIONABLE) {
          summary.missedActionable += 1;
        }
        this.detail(item, 'NON_ACTIONABLE_WRONG', []);
      }
    } else {
      for (const reason of resolved.reasons) {
        increment(summary.gateRejectionReasons, reason);
      }
    }
  }

  addFailure(): void {
    this.summary.failed += 1;
  }

  result(): { summary: ShadowReplaySummary; details: ShadowReplayDetail[] } {
    const summary = { ...this.summary };
    summary.autoResolvePrecision =
      summary.acceptedActionable > 0
        ? summary.actionableExactMatch / summary.acceptedActionable
        : null;
    summary.coverage =
      summary.replayed > 0
        ? (summary.acceptedActionable + summary.acceptedNonActionable) /
          summary.replayed
        : null;
    return { summary, details: [...this.details] };
  }

  private detail(
    item: ShadowReplayItem,
    kind: ShadowReplayDetail['kind'],
    mismatchReasons: string[],
  ): void {
    if (this.details.length >= this.detailLimit) {
      return;
    }
    this.details.push({
      understandingRunId: item.understandingRunId,
      gateDecision: item.computation.resolved.decision,
      kind,
      mismatchReasons,
    });
  }
}

function increment(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}
