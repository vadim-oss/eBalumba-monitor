import { Injectable, Logger } from '@nestjs/common';
import type { NeighbourIntegrityDiagnostics } from './neighbour-integrity-filter';

export interface MetricSummary {
  count: number;
  sum: number;
  min: number | null;
  max: number | null;
}

function emptySummary(): MetricSummary {
  return { count: 0, sum: 0, min: null, max: null };
}

function observe(summary: MetricSummary, value: number): void {
  summary.count += 1;
  summary.sum += value;
  summary.min = summary.min == null ? value : Math.min(summary.min, value);
  summary.max = summary.max == null ? value : Math.max(summary.max, value);
}

export class RagShadowMetricsSnapshot {
  /** When these counters started counting. */
  readonly startedAt = new Date();
  candidatesTotal = 0;
  exactMatchTotal = 0;
  mismatchTotal = 0;
  /**
   * Evaluation attempts whose live retrieval was unavailable. Nothing was
   * stored and the worker retries the run, so one message can count more
   * than once; these attempts are not candidates.
   */
  unavailableTotal = 0;
  gateRejectedTotal: Record<string, number> = {};
  similarityScore = emptySummary();
  verifiedNeighbourCount = emptySummary();
  conflictingSkeletonMargin = emptySummary();
  durationMs = emptySummary();
  /** Integrity filtering of retrieved neighbours; labels are fatal reason codes. */
  integrityCheckedNeighbourCount = emptySummary();
  integrityFilteredTotal: Record<string, number> = {};
  integrityWindowExhaustedTotal = 0;

  /** Counts an evaluation attempt whose live retrieval was unavailable. */
  recordUnavailable(): void {
    this.unavailableTotal += 1;
  }

  /** One stored evaluation (a candidate). */
  record(input: {
    decision: 'ACCEPTED_ACTIONABLE' | 'ACCEPTED_NON_ACTIONABLE' | 'REJECTED';
    exactMatch: boolean | null;
    reasons: string[];
    scores: number[];
    neighbourCount: number;
    conflictingSkeletonMargin: number | null;
    durationMs: number;
    integrity?: NeighbourIntegrityDiagnostics;
  }): void {
    this.candidatesTotal += 1;
    observe(this.durationMs, input.durationMs);
    if (input.integrity) {
      observe(this.integrityCheckedNeighbourCount, input.integrity.checked);
      for (const [reason, count] of Object.entries(
        input.integrity.reasonCounts,
      )) {
        this.integrityFilteredTotal[reason] =
          (this.integrityFilteredTotal[reason] ?? 0) + (count ?? 0);
      }
      if (input.integrity.windowExhausted) {
        this.integrityWindowExhaustedTotal += 1;
      }
    }
    observe(this.verifiedNeighbourCount, input.neighbourCount);
    for (const score of input.scores) {
      observe(this.similarityScore, score);
    }
    if (input.conflictingSkeletonMargin != null) {
      observe(this.conflictingSkeletonMargin, input.conflictingSkeletonMargin);
    }
    if (input.decision === 'REJECTED') {
      for (const reason of input.reasons.length > 0
        ? input.reasons
        : ['UNKNOWN']) {
        this.gateRejectedTotal[reason] =
          (this.gateRejectedTotal[reason] ?? 0) + 1;
      }
    }
    if (input.exactMatch === true) {
      this.exactMatchTotal += 1;
    } else if (input.exactMatch === false) {
      this.mismatchTotal += 1;
    }
  }
}

@Injectable()
export class RagShadowMetricsService {
  private readonly logger = new Logger(RagShadowMetricsService.name);
  readonly snapshot = new RagShadowMetricsSnapshot();

  /** Counts an evaluation attempt whose live retrieval was unavailable. */
  recordUnavailable(): void {
    this.snapshot.recordUnavailable();
  }

  record(input: Parameters<RagShadowMetricsSnapshot['record']>[0]): void {
    this.snapshot.record(input);
    // Per evaluation, so debug; `GET /insights/rag/shadow-metrics` serves
    // the same running totals.
    this.logger.debug(
      JSON.stringify({
        event: 'rag_shadow_metrics',
        candidatesTotal: this.snapshot.candidatesTotal,
        exactMatchTotal: this.snapshot.exactMatchTotal,
        mismatchTotal: this.snapshot.mismatchTotal,
        unavailableTotal: this.snapshot.unavailableTotal,
        gateRejectedTotal: this.snapshot.gateRejectedTotal,
        similarityScore: this.snapshot.similarityScore,
        verifiedNeighbourCount: this.snapshot.verifiedNeighbourCount,
        conflictingSkeletonMargin: this.snapshot.conflictingSkeletonMargin,
        durationMs: this.snapshot.durationMs,
        gateDecision: input.decision,
        exactMatch: input.exactMatch,
      }),
    );
  }
}
