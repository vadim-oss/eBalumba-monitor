import { UNDERSTANDING_NODE_KEYS } from '../../processing/graph/understanding-node-keys';
import type {
  PipelineBucketDto,
  PipelineInsightDto,
} from '../dto/pipeline-insight.dto';
import { PIPELINE_PERIOD_MS, type PipelineRange } from './pipeline-period';
import type {
  PipelineNodeDurationRow,
  PipelineResolutionRow,
} from './pipeline-insights.query';
import {
  PIPELINE_RESOLUTIONS,
  type PipelineResolution,
} from './pipeline-resolution';

/** Additive totals of one bucket; averages are derived at the end. */
class BucketTotals {
  messages = 0;
  resolutions = Object.fromEntries(
    PIPELINE_RESOLUTIONS.map((resolution) => [resolution, 0]),
  ) as Record<PipelineResolution, number>;
  durationMs = 0;
  llmCalls = 0;
  cacheHits = 0;
  fallbackUses = 0;
  budgetWaits = 0;
  budgetWaitMs = 0;
  batchSizeSum = 0;
  batchedRuns = 0;
  readonly nodes = new Map<string, { visits: number; totalMs: number }>();

  addRuns(row: PipelineResolutionRow): void {
    this.messages += row.runs;
    this.resolutions[row.bucket] += row.runs;
    this.durationMs += row.durationMs;
    this.llmCalls += row.llmCalls;
    this.cacheHits += row.cacheHits;
    this.fallbackUses += row.fallbackUses;
    this.budgetWaits += row.budgetWaits;
    this.budgetWaitMs += row.budgetWaitMs;
    this.batchSizeSum += row.batchSizeSum;
    this.batchedRuns += row.batchedRuns;
  }

  addNode(node: string, visits: number, totalMs: number): void {
    const current = this.nodes.get(node) ?? { visits: 0, totalMs: 0 };
    this.nodes.set(node, {
      visits: current.visits + visits,
      totalMs: current.totalMs + totalMs,
    });
  }

  addBucket(other: BucketTotals): void {
    this.messages += other.messages;
    for (const resolution of PIPELINE_RESOLUTIONS) {
      this.resolutions[resolution] += other.resolutions[resolution];
    }
    this.durationMs += other.durationMs;
    this.llmCalls += other.llmCalls;
    this.cacheHits += other.cacheHits;
    this.fallbackUses += other.fallbackUses;
    this.budgetWaits += other.budgetWaits;
    this.budgetWaitMs += other.budgetWaitMs;
    this.batchSizeSum += other.batchSizeSum;
    this.batchedRuns += other.batchedRuns;
    for (const [node, { visits, totalMs }] of other.nodes) {
      this.addNode(node, visits, totalMs);
    }
  }

  toDto(start: Date, end: Date): PipelineBucketDto {
    return {
      start: start.toISOString(),
      end: end.toISOString(),
      messages: this.messages,
      resolutions: { ...this.resolutions },
      llm: {
        calls: this.llmCalls,
        callsPerMessage: ratio(this.llmCalls, this.messages, 3),
        cacheHits: this.cacheHits,
        fallbackUses: this.fallbackUses,
        budgetWaits: this.budgetWaits,
        budgetWaitMs: this.budgetWaitMs,
        averageBatchSize: ratio(this.batchSizeSum, this.batchedRuns, 2),
      },
      averageRunDurationMs: ratio(this.durationMs, this.messages, 1),
      averageNodeDurationsMs: Object.fromEntries(
        orderedNodes([...this.nodes.entries()]).map(
          ([node, { visits, totalMs }]) => [
            node,
            ratio(totalMs, visits, 1) ?? 0,
          ],
        ),
      ),
    };
  }
}

/**
 * Folds the aggregated rows into one entry per bucket of the range (empty
 * buckets included), the range totals and the LLM-calls-per-message series.
 */
export function buildPipelineInsight(
  range: PipelineRange,
  runRows: readonly PipelineResolutionRow[],
  nodeRows: readonly PipelineNodeDurationRow[],
): PipelineInsightDto {
  const entries = range.bucketStarts.map((start) => ({
    start,
    totals: new BucketTotals(),
  }));
  const byStart = new Map(
    entries.map((entry) => [entry.start.getTime(), entry.totals]),
  );
  for (const row of runRows) {
    byStart.get(row.bucketStartMs)?.addRuns(row);
  }
  for (const row of nodeRows) {
    byStart.get(row.bucketStartMs)?.addNode(row.node, row.visits, row.totalMs);
  }
  const periodMs = PIPELINE_PERIOD_MS[range.period];
  const totals = new BucketTotals();
  const buckets = entries.map(({ start, totals: bucket }) => {
    totals.addBucket(bucket);
    return bucket.toDto(start, new Date(start.getTime() + periodMs));
  });
  return {
    period: range.period,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    timeZone: 'UTC',
    totals: totals.toDto(range.from, range.to),
    buckets,
    llmCallsPerMessage: buckets.map((bucket) => ({
      start: bucket.start,
      value: bucket.llm.callsPerMessage,
    })),
  };
}

/** Graph nodes in graph order, then any other key alphabetically. */
function orderedNodes<T>(entries: Array<[string, T]>): Array<[string, T]> {
  const known: readonly string[] = UNDERSTANDING_NODE_KEYS;
  const rank = (node: string) => {
    const index = known.indexOf(node);
    return index < 0 ? known.length : index;
  };
  return [...entries].sort(
    ([left], [right]) => rank(left) - rank(right) || left.localeCompare(right),
  );
}

function ratio(
  numerator: number,
  denominator: number,
  digits: number,
): number | null {
  if (denominator <= 0) {
    return null;
  }
  const scale = 10 ** digits;
  return Math.round((numerator / denominator) * scale) / scale;
}
