import { ApiProperty } from '@nestjs/swagger';
import { API_EXAMPLE } from '../../common/swagger/api-examples';

export class AiBudgetLimitsDto {
  @ApiProperty({
    description:
      'LLM calls per minute for live messages (AI_MAX_CALLS_PER_MINUTE).',
    example: 20,
  })
  liveCallsPerMinute: number;

  @ApiProperty({
    description:
      'LLM calls per minute for bulk work: demo ingestion, reprocessing, CLI (AI_BULK_MAX_CALLS_PER_MINUTE).',
    example: 10,
  })
  bulkCallsPerMinute: number;

  @ApiProperty({
    description: 'LLM calls per minute for one community source.',
    example: 6,
  })
  callsPerSourcePerMinute: number;

  @ApiProperty({
    description: 'LLM calls per minute for one official source.',
    example: 15,
  })
  callsPerOfficialSourcePerMinute: number;

  @ApiProperty({
    description: 'Calls per minute the fallback provider may take.',
    example: 10,
  })
  fallbackCallsPerMinute: number;

  @ApiProperty({
    description: 'Calls per day the fallback provider may take.',
    example: 500,
  })
  fallbackCallsPerDay: number;
}

export class AiBudgetMetricsDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Start of the current one-minute window.',
    example: API_EXAMPLE.timestamp,
  })
  windowStartedAt: string;

  @ApiProperty({
    description: 'Live calls spent in the current minute.',
    example: 4,
  })
  liveCallsThisMinute: number;

  @ApiProperty({
    description: 'Bulk calls spent in the current minute.',
    example: 0,
  })
  bulkCallsThisMinute: number;

  @ApiProperty({
    description: 'Calls queued until the next budget window.',
    example: 0,
  })
  waitingCalls: number;

  @ApiProperty({
    description: 'Fallback calls spent in the current minute.',
    example: 0,
  })
  fallbackCallsThisMinute: number;

  @ApiProperty({
    description: 'Fallback calls spent in the current 24-hour window.',
    example: 1,
  })
  fallbackCallsToday: number;

  @ApiProperty({
    type: AiBudgetLimitsDto,
    description: 'The configured limits.',
  })
  limits: AiBudgetLimitsDto;
}

export class RuntimeAiInsightDto {
  @ApiProperty({
    description: 'LLM calls are allowed (AI_ENABLED).',
    example: false,
  })
  enabled: boolean;

  @ApiProperty({
    description: 'Primary LLM provider (AI_PROVIDER).',
    example: 'gemini',
  })
  provider: string;

  @ApiProperty({
    type: AiBudgetMetricsDto,
    description:
      'The LLM call budget of this instance right now (in memory: the current minute and day windows).',
  })
  budget: AiBudgetMetricsDto;
}

export class RuntimeRagInsightDto {
  @ApiProperty({
    description:
      'An accepted Local RAG result replaces the LLM call (RAG_AUTO_RESOLVE_ENABLED).',
    example: true,
  })
  autoResolveEnabled: boolean;

  @ApiProperty({
    description:
      'Retrieval mode of Local RAG: `vector` or `hybrid` (RAG_RETRIEVAL_MODE).',
    example: 'vector',
  })
  retrievalMode: string;

  @ApiProperty({
    description:
      'VERIFIED experience rows Local RAG can learn from (the labeled corpus is bootstrapped on boot).',
    example: 109,
  })
  verifiedExperiences: number;

  @ApiProperty({
    description:
      'Revision of the VERIFIED corpus; it grows with every promotion.',
    example: 2,
  })
  corpusRevision: number;
}

export class RuntimeOfficialAlertInsightDto {
  @ApiProperty({
    description:
      'Active official alert provider (OFFICIAL_ALERT_PROVIDER; `demo+webhook` when the demo timeline also accepts webhooks).',
    example: 'demo+webhook',
  })
  provider: string;

  @ApiProperty({
    description: 'POST /official-alerts/webhook accepts signed deliveries.',
    example: true,
  })
  webhookEnabled: boolean;
}

export class RuntimeInsightDto {
  @ApiProperty({
    type: RuntimeAiInsightDto,
    description: 'LLM settings and budget.',
  })
  ai: RuntimeAiInsightDto;

  @ApiProperty({
    type: RuntimeRagInsightDto,
    description: 'Local RAG settings and corpus size.',
  })
  rag: RuntimeRagInsightDto;

  @ApiProperty({
    type: RuntimeOfficialAlertInsightDto,
    description: 'Where official alerts come from.',
  })
  officialAlerts: RuntimeOfficialAlertInsightDto;
}
