import type { UnknownTermCandidate } from '../processing/unknown-mentions/unknown-term-candidate.entity';
import type {
  MetricSummary,
  RagShadowMetricsSnapshot,
} from '../rag/rag-shadow-metrics.service';
import type {
  MetricSummaryDto,
  RagShadowMetricsDto,
  UnknownTermDto,
} from './dto/insights-response.dto';

export function toUnknownTermDto(row: UnknownTermCandidate): UnknownTermDto {
  return {
    id: row.id,
    normalizedText: row.normalizedText,
    variants: row.variants,
    occurrenceCount: row.occurrenceCount,
    distinctSourceCount: row.distinctSourceCount,
    actionableCount: row.actionableCount,
    nonActionableCount: row.nonActionableCount,
    semanticRole: row.semanticRole,
    threatTypeDistribution: row.threatTypeDistribution,
    firstSeenAt: row.firstSeenAt,
    lastSeenAt: row.lastSeenAt,
  };
}

export function toRagShadowMetricsDto(
  snapshot: RagShadowMetricsSnapshot,
): RagShadowMetricsDto {
  const exact = snapshot.exactMatchTotal;
  const mismatches = snapshot.mismatchTotal;
  return {
    since: snapshot.startedAt.toISOString(),
    candidates: snapshot.candidatesTotal,
    exactMatches: exact,
    mismatches,
    unavailable: snapshot.unavailableTotal,
    exactMatchRate: ratio(exact, exact + mismatches),
    gateRejectionsByReason: { ...snapshot.gateRejectedTotal },
    similarityScore: toSummaryDto(snapshot.similarityScore),
    verifiedNeighbourCount: toSummaryDto(snapshot.verifiedNeighbourCount),
    conflictingSkeletonMargin: toSummaryDto(snapshot.conflictingSkeletonMargin),
    durationMs: toSummaryDto(snapshot.durationMs),
    integrity: {
      checkedNeighbourCount: toSummaryDto(
        snapshot.integrityCheckedNeighbourCount,
      ),
      filteredByReason: { ...snapshot.integrityFilteredTotal },
      windowExhausted: snapshot.integrityWindowExhaustedTotal,
    },
  };
}

function toSummaryDto(summary: MetricSummary): MetricSummaryDto {
  return {
    count: summary.count,
    min: summary.min,
    max: summary.max,
    mean: ratio(summary.sum, summary.count),
  };
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}
