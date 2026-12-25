import type {
  PipelineBucketDto,
  PipelineInsightDto,
} from '../dto/pipeline-insight.dto';

const MORNING: PipelineBucketDto = {
  start: '2026-10-08T09:00:00.000Z',
  end: '2026-10-08T10:00:00.000Z',
  messages: 6,
  resolutions: {
    DETERMINISTIC: 2,
    CONTRACT: 1,
    LOCAL_RAG: 0,
    LLM: 2,
    AGENT: 0,
    UNRESOLVED: 1,
  },
  llm: {
    calls: 3,
    callsPerMessage: 0.5,
    cacheHits: 0,
    fallbackUses: 0,
    budgetWaits: 0,
    budgetWaitMs: 0,
    averageBatchSize: 1.5,
  },
  averageRunDurationMs: 512.3,
  averageNodeDurationsMs: {
    normalize: 0.4,
    lookupAliases: 2.2,
    linkClaims: 1.4,
    localRag: 31.5,
    llmClaimLinking: 1450.2,
    validate: 0.2,
  },
};

const NOON: PipelineBucketDto = {
  start: '2026-10-08T10:00:00.000Z',
  end: '2026-10-08T11:00:00.000Z',
  messages: 14,
  resolutions: {
    DETERMINISTIC: 7,
    CONTRACT: 2,
    LOCAL_RAG: 3,
    LLM: 1,
    AGENT: 0,
    UNRESOLVED: 1,
  },
  llm: {
    calls: 1,
    callsPerMessage: 0.071,
    cacheHits: 1,
    fallbackUses: 0,
    budgetWaits: 0,
    budgetWaitMs: 0,
    averageBatchSize: 1,
  },
  averageRunDurationMs: 96.8,
  averageNodeDurationsMs: {
    normalize: 0.3,
    lookupAliases: 1.9,
    linkClaims: 1.2,
    localRag: 27.9,
    llmClaimLinking: 1302.6,
    validate: 0.2,
  },
};

/**
 * Swagger example of `GET /insights/pipeline?period=hour`: two hours of the
 * Arcadia demo feed in which the LLM share falls as Local RAG takes over.
 */
export const PIPELINE_INSIGHT_EXAMPLE: PipelineInsightDto = {
  period: 'hour',
  from: '2026-10-08T09:00:00.000Z',
  to: '2026-10-08T11:00:00.000Z',
  timeZone: 'UTC',
  totals: {
    start: '2026-10-08T09:00:00.000Z',
    end: '2026-10-08T11:00:00.000Z',
    messages: 20,
    resolutions: {
      DETERMINISTIC: 9,
      CONTRACT: 3,
      LOCAL_RAG: 3,
      LLM: 3,
      AGENT: 0,
      UNRESOLVED: 2,
    },
    llm: {
      calls: 4,
      callsPerMessage: 0.2,
      cacheHits: 1,
      fallbackUses: 0,
      budgetWaits: 0,
      budgetWaitMs: 0,
      averageBatchSize: 1.33,
    },
    averageRunDurationMs: 221.5,
    averageNodeDurationsMs: {
      normalize: 0.3,
      lookupAliases: 2,
      linkClaims: 1.3,
      localRag: 29.7,
      llmClaimLinking: 1401.7,
      validate: 0.2,
    },
  },
  buckets: [MORNING, NOON],
  llmCallsPerMessage: [
    { start: MORNING.start, value: 0.5 },
    { start: NOON.start, value: 0.071 },
  ],
};
