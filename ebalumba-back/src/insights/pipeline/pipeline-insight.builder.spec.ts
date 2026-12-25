import { buildPipelineInsight } from './pipeline-insight.builder';
import { resolvePipelineRange } from './pipeline-period';
import type { PipelineResolutionRow } from './pipeline-insights.query';
import { PipelineResolution } from './pipeline-resolution';

const NINE = Date.parse('2026-10-08T09:00:00Z');
const TEN = Date.parse('2026-10-08T10:00:00Z');

function row(
  bucketStartMs: number,
  bucket: PipelineResolutionRow['bucket'],
  values: Partial<PipelineResolutionRow> = {},
): PipelineResolutionRow {
  return {
    bucketStartMs,
    bucket,
    runs: 1,
    durationMs: 0,
    llmCalls: 0,
    cacheHits: 0,
    fallbackUses: 0,
    budgetWaits: 0,
    budgetWaitMs: 0,
    batchSizeSum: 0,
    batchedRuns: 0,
    ...values,
  };
}

const RANGE = resolvePipelineRange(
  { period: 'hour', from: '2026-10-08T09:00:00Z', to: '2026-10-08T12:00:00Z' },
  new Date('2026-10-08T12:00:00Z'),
);

describe('buildPipelineInsight', () => {
  it('fills every bucket, empty ones with zeros and null averages', () => {
    const insight = buildPipelineInsight(RANGE, [], []);

    expect(insight.buckets.map((bucket) => bucket.start)).toEqual([
      '2026-10-08T09:00:00.000Z',
      '2026-10-08T10:00:00.000Z',
      '2026-10-08T11:00:00.000Z',
    ]);
    expect(insight.buckets[2]).toEqual({
      start: '2026-10-08T11:00:00.000Z',
      end: '2026-10-08T12:00:00.000Z',
      messages: 0,
      resolutions: {
        DETERMINISTIC: 0,
        CONTRACT: 0,
        LOCAL_RAG: 0,
        LLM: 0,
        AGENT: 0,
        UNRESOLVED: 0,
      },
      llm: {
        calls: 0,
        callsPerMessage: null,
        cacheHits: 0,
        fallbackUses: 0,
        budgetWaits: 0,
        budgetWaitMs: 0,
        averageBatchSize: null,
      },
      averageRunDurationMs: null,
      averageNodeDurationsMs: {},
    });
    expect(insight.llmCallsPerMessage.map((point) => point.value)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('counts resolutions per bucket and derives the per-message series', () => {
    const insight = buildPipelineInsight(
      RANGE,
      [
        row(NINE, PipelineResolution.LLM, {
          runs: 2,
          durationMs: 2400,
          llmCalls: 3,
          fallbackUses: 1,
          budgetWaits: 1,
          budgetWaitMs: 900,
          batchSizeSum: 5,
          batchedRuns: 2,
        }),
        row(NINE, PipelineResolution.DETERMINISTIC, {
          runs: 2,
          durationMs: 40,
        }),
        row(TEN, PipelineResolution.LOCAL_RAG, { runs: 3, durationMs: 90 }),
        row(TEN, PipelineResolution.CONTRACT, { durationMs: 10 }),
        row(TEN, PipelineResolution.LLM, {
          llmCalls: 1,
          cacheHits: 1,
          durationMs: 900,
          batchSizeSum: 1,
          batchedRuns: 1,
        }),
      ],
      [],
    );

    const [nine, ten] = insight.buckets;
    expect(nine.messages).toBe(4);
    expect(nine.resolutions).toMatchObject({ LLM: 2, DETERMINISTIC: 2 });
    expect(nine.llm).toEqual({
      calls: 3,
      callsPerMessage: 0.75,
      cacheHits: 0,
      fallbackUses: 1,
      budgetWaits: 1,
      budgetWaitMs: 900,
      averageBatchSize: 2.5,
    });
    expect(nine.averageRunDurationMs).toBe(610);
    expect(ten.messages).toBe(5);
    expect(ten.resolutions).toMatchObject({
      LOCAL_RAG: 3,
      CONTRACT: 1,
      LLM: 1,
    });
    expect(ten.averageRunDurationMs).toBe(200);
    expect(insight.llmCallsPerMessage).toEqual([
      { start: '2026-10-08T09:00:00.000Z', value: 0.75 },
      { start: '2026-10-08T10:00:00.000Z', value: 0.2 },
      { start: '2026-10-08T11:00:00.000Z', value: null },
    ]);
    expect(insight.totals).toMatchObject({
      start: '2026-10-08T09:00:00.000Z',
      end: '2026-10-08T12:00:00.000Z',
      messages: 9,
      resolutions: {
        DETERMINISTIC: 2,
        CONTRACT: 1,
        LOCAL_RAG: 3,
        LLM: 3,
        AGENT: 0,
        UNRESOLVED: 0,
      },
      llm: { calls: 4, callsPerMessage: 0.444, averageBatchSize: 2 },
    });
  });

  it('averages node durations per visit in graph order and ignores rows outside the range', () => {
    const insight = buildPipelineInsight(
      RANGE,
      [row(Date.parse('2026-10-08T08:00:00Z'), PipelineResolution.LLM)],
      [
        { bucketStartMs: NINE, node: 'validate', visits: 2, totalMs: 0.6 },
        { bucketStartMs: NINE, node: 'normalize', visits: 2, totalMs: 1 },
        { bucketStartMs: TEN, node: 'normalize', visits: 1, totalMs: 2 },
        { bucketStartMs: TEN, node: 'extraStep', visits: 1, totalMs: 5 },
      ],
    );

    expect(Object.entries(insight.buckets[0].averageNodeDurationsMs)).toEqual([
      ['normalize', 0.5],
      ['validate', 0.3],
    ]);
    expect(Object.keys(insight.totals.averageNodeDurationsMs)).toEqual([
      'normalize',
      'validate',
      'extraStep',
    ]);
    expect(insight.totals.averageNodeDurationsMs.normalize).toBe(1);
    expect(insight.totals.messages).toBe(0);
  });
});
