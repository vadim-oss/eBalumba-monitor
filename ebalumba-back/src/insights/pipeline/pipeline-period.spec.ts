import {
  InvalidPipelineRangeError,
  MAX_PIPELINE_BUCKETS,
  resolvePipelineRange,
} from './pipeline-period';

const NOW = new Date('2026-10-08T12:34:56.000Z');

describe('resolvePipelineRange', () => {
  it('defaults to the last 24 UTC hours ending with the current hour', () => {
    const range = resolvePipelineRange({}, NOW);

    expect(range.period).toBe('hour');
    expect(range.to).toEqual(NOW);
    expect(range.from.toISOString()).toBe('2026-10-07T13:00:00.000Z');
    expect(range.bucketStarts).toHaveLength(24);
    expect(range.bucketStarts.at(-1)?.toISOString()).toBe(
      '2026-10-08T12:00:00.000Z',
    );
  });

  it('defaults to the last 30 UTC days for period=day', () => {
    const range = resolvePipelineRange({ period: 'day' }, NOW);

    expect(range.from.toISOString()).toBe('2026-09-09T00:00:00.000Z');
    expect(range.bucketStarts).toHaveLength(30);
    expect(range.bucketStarts[0].toISOString()).toBe(
      '2026-09-09T00:00:00.000Z',
    );
  });

  it('aligns an explicit range to UTC buckets, partial ends included', () => {
    const range = resolvePipelineRange(
      {
        period: 'hour',
        from: '2026-10-08T09:30:00+03:00',
        to: '2026-10-08T08:15:00Z',
      },
      NOW,
    );

    expect(range.from.toISOString()).toBe('2026-10-08T06:30:00.000Z');
    expect(range.bucketStarts.map((start) => start.toISOString())).toEqual([
      '2026-10-08T06:00:00.000Z',
      '2026-10-08T07:00:00.000Z',
      '2026-10-08T08:00:00.000Z',
    ]);
  });

  it('rejects an empty or reversed range', () => {
    expect(() =>
      resolvePipelineRange(
        { from: '2026-10-08T10:00:00Z', to: '2026-10-08T10:00:00Z' },
        NOW,
      ),
    ).toThrow(InvalidPipelineRangeError);
  });

  it('rejects more than the maximum number of buckets', () => {
    const to = '2026-10-08T00:00:00Z';
    const from = new Date(
      Date.parse(to) - (MAX_PIPELINE_BUCKETS + 1) * 3_600_000,
    ).toISOString();

    expect(() => resolvePipelineRange({ from, to }, NOW)).toThrow(
      /at most 744/,
    );
    expect(
      resolvePipelineRange(
        {
          from: new Date(
            Date.parse(to) - MAX_PIPELINE_BUCKETS * 3_600_000,
          ).toISOString(),
          to,
        },
        NOW,
      ).bucketStarts,
    ).toHaveLength(MAX_PIPELINE_BUCKETS);
  });
});
