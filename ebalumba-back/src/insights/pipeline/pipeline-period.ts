export const PIPELINE_PERIODS = ['hour', 'day'] as const;
export type PipelinePeriod = (typeof PIPELINE_PERIODS)[number];

export const PIPELINE_PERIOD_MS: Record<PipelinePeriod, number> = {
  hour: 3_600_000,
  day: 86_400_000,
};

/** Postgres interval of one bucket (`date_bin` stride). */
export const PIPELINE_PERIOD_INTERVAL: Record<PipelinePeriod, string> = {
  hour: '1 hour',
  day: '1 day',
};

/** Buckets covered when `from` is omitted: the last day hourly, the last 30 days daily. */
export const DEFAULT_PIPELINE_BUCKETS: Record<PipelinePeriod, number> = {
  hour: 24,
  day: 30,
};

/** Upper bound on buckets per request: 31 days hourly, about two years daily. */
export const MAX_PIPELINE_BUCKETS = 744;

export class InvalidPipelineRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPipelineRangeError';
  }
}

export interface PipelineRangeInput {
  period?: PipelinePeriod;
  from?: string;
  to?: string;
}

/**
 * The time range of a pipeline insight: runs created in `[from, to)`,
 * grouped into UTC-aligned buckets of one period. The first and last bucket
 * may be partial.
 */
export interface PipelineRange {
  period: PipelinePeriod;
  from: Date;
  to: Date;
  /** Start of every bucket from the one containing `from` up to `to`. */
  bucketStarts: Date[];
}

export function resolvePipelineRange(
  input: PipelineRangeInput,
  now: Date,
): PipelineRange {
  const period = input.period ?? 'hour';
  const periodMs = PIPELINE_PERIOD_MS[period];
  const to = input.to ? new Date(input.to) : now;
  const from = input.from
    ? new Date(input.from)
    : new Date(
        alignDown(to.getTime(), periodMs) -
          (DEFAULT_PIPELINE_BUCKETS[period] - 1) * periodMs,
      );
  if (from.getTime() >= to.getTime()) {
    throw new InvalidPipelineRangeError('`from` must be before `to`');
  }
  const first = alignDown(from.getTime(), periodMs);
  const count = Math.ceil((to.getTime() - first) / periodMs);
  if (count > MAX_PIPELINE_BUCKETS) {
    throw new InvalidPipelineRangeError(
      `The range spans ${count} ${period} buckets; at most ${MAX_PIPELINE_BUCKETS} are allowed`,
    );
  }
  const bucketStarts = Array.from(
    { length: count },
    (_, index) => new Date(first + index * periodMs),
  );
  return { period, from, to, bucketStarts };
}

/** Start of the UTC-aligned bucket containing `epochMs`. */
function alignDown(epochMs: number, periodMs: number): number {
  return Math.floor(epochMs / periodMs) * periodMs;
}
