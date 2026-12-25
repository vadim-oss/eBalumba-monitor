import type { PipelineResolution } from './pipeline-resolution';
import { pipelineResolutionCaseSql } from './pipeline-resolution';

/**
 * SQL over `message_understanding_runs` for `GET /insights/pipeline`.
 * `created_at` is a `timestamptz` (an absolute instant), so the range bounds
 * are compared as instants, which keeps the `created_at` index usable.
 * Buckets are fixed strides counted from the Unix epoch
 * (`TIMESTAMPTZ '1970-01-01 00:00:00+00'`): `date_bin` over two `timestamptz`
 * values works in absolute time, so neither the session nor the driver time
 * zone moves a bucket, and bucket starts come back as epoch milliseconds.
 * Only runs the pipeline recorded count (`resolution_method IS NOT NULL`);
 * labeled corpus rows are not pipeline work.
 *
 * Named parameters: `:stride` (interval text), `:from`, `:to` (ISO instants).
 */
function runsInRange(runsTable: string, join = ''): string {
  return `
    FROM ${runsTable} r ${join}
    WHERE r.resolution_method IS NOT NULL
      AND r.created_at >= CAST(:from AS timestamptz)
      AND r.created_at < CAST(:to AS timestamptz)`;
}

const BUCKET_START_MS = `(extract(epoch FROM date_bin(CAST(:stride AS interval), r.created_at, TIMESTAMPTZ '1970-01-01 00:00:00+00')) * 1000)::float8`;

/** One row per bucket and resolution bucket: run counts and LLM totals. */
export function pipelineResolutionQuery(runsTable: string): string {
  return `
    SELECT
      ${BUCKET_START_MS} AS "bucketStartMs",
      ${pipelineResolutionCaseSql()} AS "bucket",
      count(*)::int AS "runs",
      sum(r.duration_ms)::float8 AS "durationMs",
      sum(r.llm_calls)::float8 AS "llmCalls",
      sum(r.llm_cache_hits)::float8 AS "cacheHits",
      sum(r.llm_fallback_uses)::float8 AS "fallbackUses",
      sum(r.llm_budget_waits)::float8 AS "budgetWaits",
      sum(r.llm_budget_wait_ms)::float8 AS "budgetWaitMs",
      coalesce(sum(r.llm_batch_size), 0)::float8 AS "batchSizeSum",
      count(r.llm_batch_size)::int AS "batchedRuns"
    ${runsInRange(runsTable)}
    GROUP BY 1, 2`;
}

/** One row per bucket and graph node: visits and summed wall time. */
export function pipelineNodeDurationQuery(runsTable: string): string {
  return `
    SELECT
      ${BUCKET_START_MS} AS "bucketStartMs",
      d.key AS "node",
      count(*)::int AS "visits",
      sum(d.value::float8)::float8 AS "totalMs"
    ${runsInRange(
      runsTable,
      'CROSS JOIN LATERAL jsonb_each_text(r.node_durations_ms) AS d(key, value)',
    )}
    GROUP BY 1, 2`;
}

export interface PipelineResolutionRow {
  bucketStartMs: number;
  bucket: PipelineResolution;
  runs: number;
  durationMs: number;
  llmCalls: number;
  cacheHits: number;
  fallbackUses: number;
  budgetWaits: number;
  budgetWaitMs: number;
  batchSizeSum: number;
  batchedRuns: number;
}

export interface PipelineNodeDurationRow {
  bucketStartMs: number;
  node: string;
  visits: number;
  totalMs: number;
}
