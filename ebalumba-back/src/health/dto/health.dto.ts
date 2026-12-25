import { REDIS_STATES, type RedisState } from '../../cache/redis.service';
import { ApiProperty } from '@nestjs/swagger';
import { SourceType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import type { SourceAdapterState } from '../../source/interfaces/source-adapter.interface';

export const HEALTH_STATUSES = ['ok', 'degraded', 'down'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

const SOURCE_ADAPTER_STATES = [
  'disabled',
  'stopped',
  'starting',
  'running',
  'idle',
  'failed',
] as const satisfies readonly SourceAdapterState[];

export class SourceAdapterHealthDto {
  @ApiProperty({
    enum: SourceType,
    enumName: 'SourceType',
    description: 'Source type the adapter serves.',
    example: SourceType.TELEGRAM,
  })
  sourceType: SourceType;

  @ApiProperty({
    enum: SOURCE_ADAPTER_STATES,
    enumName: 'SourceAdapterState',
    description:
      '`failed` means the adapter gave up (invalid configuration, no authorization, no connection within the retry window, or a connection that stopped reconnecting); only a restart starts it again.',
    example: 'disabled',
  })
  state: SourceAdapterState;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why the adapter is in this state, when that is not obvious.',
    example: null,
  })
  detail: string | null;
}

export class HealthDto {
  @ApiProperty({
    enum: HEALTH_STATUSES,
    enumName: 'HealthStatus',
    description:
      '`ok` when PostgreSQL answers, its extensions are installed and no source adapter failed; `degraded` when a source adapter failed; `down` (HTTP 503) when PostgreSQL or its extensions are missing. Redis does not change the status: the service keeps working without its cache.',
    example: 'ok',
  })
  status: HealthStatus;

  @ApiProperty({ description: 'Postgres answers a query.', example: true })
  postgres: boolean;

  @ApiProperty({
    enum: REDIS_STATES,
    enumName: 'RedisState',
    description:
      '`up` when Redis answers a ping, `down` when it does not, `disabled` while the LLM answer cache is off (`AI_ENABLED` or `AI_CACHING_ENABLED` false), in which case no connection is opened.',
    example: 'disabled',
  })
  redis: RedisState;

  @ApiProperty({
    description:
      'The extensions the pipeline needs (`postgis`, `vector`, `pg_trgm`) are installed.',
    example: true,
  })
  pgvector: boolean;

  @ApiProperty({
    type: [SourceAdapterHealthDto],
    description: 'State of every networked source adapter (Telegram).',
  })
  sources: SourceAdapterHealthDto[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Server time of the check.',
    example: API_EXAMPLE.timestamp,
  })
  timestamp: string;
}
