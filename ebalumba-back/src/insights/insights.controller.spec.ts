import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UnknownSemanticRole } from '../common/enums';
import type { UnknownTermCandidate } from '../processing/unknown-mentions/unknown-term-candidate.entity';
import type { UnknownTermService } from '../processing/unknown-mentions/unknown-term.service';
import {
  RagShadowMetricsSnapshot,
  type RagShadowMetricsService,
} from '../rag/rag-shadow-metrics.service';
import { PipelineInsightsQueryDto } from './dto/pipeline-insight.dto';
import { UnknownTermsQueryDto } from './dto/unknown-terms-query.dto';
import { InsightsController } from './insights.controller';
import type { MessageRunInsightsService } from './message-run-insights.service';
import { InvalidPipelineRangeError } from './pipeline/pipeline-period';
import type { PipelineInsightsService } from './pipeline/pipeline-insights.service';
import type { RuntimeInsightsService } from './runtime-insights.service';

function candidate(): UnknownTermCandidate {
  return {
    id: 'c0ffee00-0000-4000-8000-000000000001',
    normalizedText: 'the beast',
    variants: ['the Beast'],
    occurrenceCount: 4,
    distinctSourceCount: 2,
    actionableCount: 3,
    nonActionableCount: 1,
    threatTypeDistribution: [],
    semanticRole: UnknownSemanticRole.THREAT_TERM,
    firstSeenAt: new Date('2026-10-06T10:00:00.000Z'),
    lastSeenAt: new Date('2026-10-06T11:00:00.000Z'),
    updatedAt: new Date('2026-10-06T11:00:00.000Z'),
  };
}

function setup() {
  const unknownTerms = { list: jest.fn().mockResolvedValue([candidate()]) };
  const ragShadow = { snapshot: new RagShadowMetricsSnapshot() };
  const pipeline = { forRange: jest.fn() };
  const messageRuns = { forMessage: jest.fn() };
  const runtime = { snapshot: jest.fn() };
  const controller = new InsightsController(
    unknownTerms as unknown as UnknownTermService,
    ragShadow as unknown as RagShadowMetricsService,
    pipeline as unknown as PipelineInsightsService,
    messageRuns as unknown as MessageRunInsightsService,
    runtime as unknown as RuntimeInsightsService,
  );
  return {
    controller,
    unknownTerms,
    ragShadow,
    pipeline,
    messageRuns,
    runtime,
  };
}

describe('InsightsController', () => {
  it('lists unknown terms with the query filters and without review or status fields', async () => {
    const { controller, unknownTerms } = setup();
    const query = { minOccurrences: 2, sort: 'lastSeenAt' as const };

    const result = await controller.listUnknownTerms(query);

    expect(unknownTerms.list).toHaveBeenCalledWith(query);
    expect(result).toEqual([
      {
        id: 'c0ffee00-0000-4000-8000-000000000001',
        normalizedText: 'the beast',
        variants: ['the Beast'],
        occurrenceCount: 4,
        distinctSourceCount: 2,
        actionableCount: 3,
        nonActionableCount: 1,
        semanticRole: UnknownSemanticRole.THREAT_TERM,
        threatTypeDistribution: [],
        firstSeenAt: new Date('2026-10-06T10:00:00.000Z'),
        lastSeenAt: new Date('2026-10-06T11:00:00.000Z'),
      },
    ]);
    expect(Object.keys(result[0]).sort()).toEqual([
      'actionableCount',
      'distinctSourceCount',
      'firstSeenAt',
      'id',
      'lastSeenAt',
      'nonActionableCount',
      'normalizedText',
      'occurrenceCount',
      'semanticRole',
      'threatTypeDistribution',
      'variants',
    ]);
  });

  it('reports empty shadow metrics with null rates instead of NaN', () => {
    const { controller, ragShadow } = setup();

    const result = controller.getRagShadowMetrics();

    expect(result.candidates).toBe(0);
    expect(result.exactMatchRate).toBeNull();
    expect(result.similarityScore).toEqual({
      count: 0,
      min: null,
      max: null,
      mean: null,
    });
    expect(result.since).toBe(ragShadow.snapshot.startedAt.toISOString());
  });

  it('summarises recorded shadow evaluations', () => {
    const { controller, ragShadow } = setup();
    ragShadow.snapshot.record({
      decision: 'ACCEPTED_ACTIONABLE',
      exactMatch: true,
      reasons: [],
      scores: [0.9, 0.8],
      neighbourCount: 2,
      conflictingSkeletonMargin: null,
      durationMs: 12,
    });
    ragShadow.snapshot.record({
      decision: 'REJECTED',
      exactMatch: false,
      reasons: ['LOW_SIMILARITY'],
      scores: [0.4],
      neighbourCount: 1,
      conflictingSkeletonMargin: 0.1,
      durationMs: 8,
      integrity: {
        checked: 3,
        filtered: 1,
        reasonCounts: { INCOMPATIBLE_VERSIONS: 1 },
        windowExhausted: true,
      },
    });

    ragShadow.snapshot.recordUnavailable();

    const result = controller.getRagShadowMetrics();

    expect(result).toMatchObject({
      candidates: 2,
      unavailable: 1,
      exactMatches: 1,
      mismatches: 1,
      exactMatchRate: 0.5,
      gateRejectionsByReason: { LOW_SIMILARITY: 1 },
      durationMs: { count: 2, min: 8, max: 12, mean: 10 },
      integrity: {
        filteredByReason: { INCOMPATIBLE_VERSIONS: 1 },
        windowExhausted: 1,
      },
    });
    expect(result.similarityScore.mean).toBeCloseTo(0.7);
  });
});

describe('InsightsController pipeline', () => {
  it('hands the validated query to the pipeline insights', async () => {
    const { controller, pipeline } = setup();
    const insight = { period: 'day', buckets: [] };
    pipeline.forRange.mockResolvedValue(insight);
    const query = { period: 'day' as const, from: '2026-10-01T00:00:00Z' };

    await expect(controller.getPipeline(query)).resolves.toBe(insight);
    expect(pipeline.forRange).toHaveBeenCalledWith(query);
  });

  it('answers 400 for an empty or oversized range', async () => {
    const { controller, pipeline } = setup();
    pipeline.forRange.mockRejectedValue(
      new InvalidPipelineRangeError('`from` must be before `to`'),
    );

    await expect(
      controller.getPipeline({
        from: '2026-10-08T12:00:00Z',
        to: '2026-10-08T06:00:00Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('passes other failures through', async () => {
    const { controller, pipeline } = setup();
    const failure = new Error('connection refused');
    pipeline.forRange.mockRejectedValue(failure);

    await expect(controller.getPipeline({})).rejects.toBe(failure);
  });
});

describe('InsightsController message runs and runtime', () => {
  const RAW_ID = '0f9e8d7c-6b5a-4392-8171-605f4e3d2c1b';

  it('returns the stored understanding of a message', async () => {
    const { controller, messageRuns } = setup();
    const insight = { rawMessageId: RAW_ID, signals: [] };
    messageRuns.forMessage.mockResolvedValue(insight);

    await expect(controller.getMessageRun(RAW_ID)).resolves.toBe(insight);
    expect(messageRuns.forMessage).toHaveBeenCalledWith(RAW_ID);
  });

  it('answers 404 for an unknown message', async () => {
    const { controller, messageRuns } = setup();
    messageRuns.forMessage.mockResolvedValue(null);

    await expect(controller.getMessageRun(RAW_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns the runtime snapshot', async () => {
    const { controller, runtime } = setup();
    const snapshot = { ai: { enabled: false, provider: 'gemini' } };
    runtime.snapshot.mockResolvedValue(snapshot);

    await expect(controller.getRuntime()).resolves.toBe(snapshot);
  });
});

describe('UnknownTermsQueryDto', () => {
  it('coerces numeric query strings', async () => {
    const dto = plainToInstance(UnknownTermsQueryDto, {
      minOccurrences: '3',
      minDistinctSources: '2',
      sort: 'occurrenceCount',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.minOccurrences).toBe(3);
    expect(dto.minDistinctSources).toBe(2);
  });

  it('rejects unknown enum values, sorts and non-positive counts', async () => {
    const dto = plainToInstance(UnknownTermsQueryDto, {
      semanticRole: 'DONE',
      sort: 'confidence',
      minOccurrences: '0',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property).sort()).toEqual([
      'minOccurrences',
      'semanticRole',
      'sort',
    ]);
  });
});

describe('PipelineInsightsQueryDto', () => {
  it('accepts no parameters and a full set', async () => {
    await expect(
      validate(plainToInstance(PipelineInsightsQueryDto, {})),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(PipelineInsightsQueryDto, {
          period: 'day',
          from: '2026-10-01T00:00:00Z',
          to: '2026-10-08T00:00:00.000Z',
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('rejects an unknown period and malformed timestamps', async () => {
    const dto = plainToInstance(PipelineInsightsQueryDto, {
      period: 'week',
      from: 'yesterday',
      to: '2026-13-01T00:00:00Z',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property).sort()).toEqual([
      'from',
      'period',
      'to',
    ]);
  });
});
