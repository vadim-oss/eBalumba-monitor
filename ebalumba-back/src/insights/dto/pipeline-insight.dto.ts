import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional } from 'class-validator';
import {
  DEFAULT_PIPELINE_BUCKETS,
  MAX_PIPELINE_BUCKETS,
  PIPELINE_PERIODS,
  type PipelinePeriod,
} from '../pipeline/pipeline-period';
import { pipelineResolutionRulesText } from '../pipeline/pipeline-resolution';

export class PipelineInsightsQueryDto {
  @ApiPropertyOptional({
    enum: PIPELINE_PERIODS,
    enumName: 'PipelinePeriod',
    default: 'hour',
    description: 'Bucket size; buckets are aligned to UTC hours or days.',
    example: 'hour',
  })
  @IsOptional()
  @IsIn(PIPELINE_PERIODS)
  period?: PipelinePeriod;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-10-08T06:00:00Z',
    description: `Inclusive start. Default: the start of the bucket ${DEFAULT_PIPELINE_BUCKETS.hour - 1} hours (period=hour) or ${DEFAULT_PIPELINE_BUCKETS.day - 1} days (period=day) before \`to\`. At most ${MAX_PIPELINE_BUCKETS} buckets per request.`,
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    example: '2026-10-08T12:00:00Z',
    description: 'Exclusive end. Default: now. Must be after `from`.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class PipelineResolutionCountsDto {
  @ApiProperty({
    description:
      'Decided without RAG or LLM: resolutionMethod DETERMINISTIC or ALIAS, and RULE runs without a finalising contract.',
    example: 41,
  })
  DETERMINISTIC: number;

  @ApiProperty({
    description:
      'Runs with resolutionMethod RULE whose message structure contract matched and finalised the message (contract_matched and deterministic_finalization_eligible); a RULE run without a matched contract counts as DETERMINISTIC.',
    example: 12,
  })
  CONTRACT: number;

  @ApiProperty({
    description: 'Decided by Local RAG from verified past decisions.',
    example: 9,
  })
  LOCAL_RAG: number;

  @ApiProperty({
    description: 'Decided by the structured LLM call.',
    example: 3,
  })
  LLM: number;

  @ApiProperty({
    description:
      'A place-name tie settled by the tool-calling ambiguity agent.',
    example: 1,
  })
  AGENT: number;

  @ApiProperty({
    description: 'Not decided (failed runs included).',
    example: 4,
  })
  UNRESOLVED: number;
}

export class PipelineLlmUsageDto {
  @ApiProperty({
    description:
      'Provider requests sent for these messages, primary and fallback, answered or not; a batched request counts once per message in it.',
    example: 5,
  })
  calls: number;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'calls / messages; null without messages.',
    example: 0.07,
  })
  callsPerMessage: number | null;

  @ApiProperty({
    description: 'Answers served from the AI cache.',
    example: 2,
  })
  cacheHits: number;

  @ApiProperty({
    description: 'Requests handed to the fallback provider.',
    example: 0,
  })
  fallbackUses: number;

  @ApiProperty({
    description: 'Requests that queued for the call budget.',
    example: 1,
  })
  budgetWaits: number;

  @ApiProperty({
    description: 'Time those requests spent queued.',
    example: 1800,
  })
  budgetWaitMs: number;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Mean size of the batch a message was sent in, over messages sent through the batch coordinator; null without any.',
    example: 2.5,
  })
  averageBatchSize: number | null;
}

export class PipelineBucketDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Inclusive start of the bucket.',
    example: '2026-10-08T11:00:00.000Z',
  })
  start: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Exclusive end of the bucket.',
    example: '2026-10-08T12:00:00.000Z',
  })
  end: string;

  @ApiProperty({
    description: 'Pipeline runs (a reprocessed message counts again).',
    example: 70,
  })
  messages: number;

  @ApiProperty({
    type: PipelineResolutionCountsDto,
    description: `Messages per resolution; they sum to \`messages\`. Mapping from the stored run, first match wins: ${pipelineResolutionRulesText()}.`,
  })
  resolutions: PipelineResolutionCountsDto;

  @ApiProperty({
    type: PipelineLlmUsageDto,
    description: 'LLM usage of these messages.',
  })
  llm: PipelineLlmUsageDto;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Mean run duration (pipeline only, without publishing); null without messages.',
    example: 38.4,
  })
  averageRunDurationMs: number | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description:
      'Mean wall time per graph node over the runs that visited it, in graph order.',
    example: {
      normalize: 0.4,
      lookupAliases: 2.1,
      linkClaims: 1.3,
      localRag: 24.7,
      llmClaimLinking: 1210.5,
      validate: 0.2,
    },
  })
  averageNodeDurationsMs: Record<string, number>;
}

export class PipelineSeriesPointDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Start of the bucket.',
    example: '2026-10-08T11:00:00.000Z',
  })
  start: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'LLM calls per message in the bucket; null without messages.',
    example: 0.07,
  })
  value: number | null;
}

export class PipelineInsightDto {
  @ApiProperty({
    enum: PIPELINE_PERIODS,
    enumName: 'PipelinePeriod',
    description: 'Bucket size used.',
    example: 'hour',
  })
  period: PipelinePeriod;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Inclusive start of the range, aligned to the bucket size.',
    example: '2026-10-07T13:00:00.000Z',
  })
  from: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Exclusive end of the range.',
    example: '2026-10-08T13:00:00.000Z',
  })
  to: string;

  @ApiProperty({
    description: 'Time zone of the bucket boundaries (always UTC).',
    example: 'UTC',
  })
  timeZone: 'UTC';

  @ApiProperty({
    type: PipelineBucketDto,
    description: 'The whole range as one bucket.',
  })
  totals: PipelineBucketDto;

  @ApiProperty({
    type: [PipelineBucketDto],
    description:
      'Every bucket of the range in time order, empty ones included.',
  })
  buckets: PipelineBucketDto[];

  @ApiProperty({
    type: [PipelineSeriesPointDto],
    description:
      'LLM calls per message per bucket (`buckets[].llm.callsPerMessage`): falls as the deterministic rules, contracts and the Local RAG corpus take over messages the LLM used to decide.',
  })
  llmCallsPerMessage: PipelineSeriesPointDto[];
}
