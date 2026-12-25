import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { API_EXAMPLE } from '../common/swagger/api-examples';
import { UnknownTermService } from '../processing/unknown-mentions/unknown-term.service';
import { RagShadowMetricsService } from '../rag/rag-shadow-metrics.service';
import {
  RagShadowMetricsDto,
  UnknownTermDto,
} from './dto/insights-response.dto';
import { MessageRunInsightDto } from './dto/message-run-insight.dto';
import {
  PipelineInsightDto,
  PipelineInsightsQueryDto,
} from './dto/pipeline-insight.dto';
import { RuntimeInsightDto } from './dto/runtime-insight.dto';
import { UnknownTermsQueryDto } from './dto/unknown-terms-query.dto';
import { MessageRunInsightsService } from './message-run-insights.service';
import { RuntimeInsightsService } from './runtime-insights.service';
import { toRagShadowMetricsDto, toUnknownTermDto } from './insights.mapper';
import { InvalidPipelineRangeError } from './pipeline/pipeline-period';
import { PipelineInsightsService } from './pipeline/pipeline-insights.service';
import { PIPELINE_INSIGHT_EXAMPLE } from './pipeline/pipeline-insight.example';

export const INSIGHTS_API_TAG = 'insights';

/**
 * Read-only views over what the pipeline has learned and how it resolved
 * messages. Pipeline numbers, message runs and unknown terms come from the
 * database; the RAG shadow counters and the LLM budget live in process
 * memory and cover the time since their counters started (`since`).
 */
@ApiTags(INSIGHTS_API_TAG)
@Controller({ path: 'insights', version: '1' })
export class InsightsController {
  constructor(
    private readonly unknownTerms: UnknownTermService,
    private readonly ragShadow: RagShadowMetricsService,
    private readonly pipeline: PipelineInsightsService,
    private readonly messageRuns: MessageRunInsightsService,
    private readonly runtime: RuntimeInsightsService,
  ) {}

  @Get('unknown-terms')
  @ApiOperation({
    summary:
      'List terms the pipeline saw but could not map to a rule or alias.',
    description:
      'Unknown-term mining records what the LLM flagged as an unrecognised hazard word, place or name, so a person can extend the seed dictionaries; nothing here changes processing.',
  })
  @ApiOkResponse({ type: [UnknownTermDto] })
  @ApiErrorResponses({
    badRequest: 'An unknown enum value, a count below 1, or an unknown sort.',
  })
  async listUnknownTerms(
    @Query() query: UnknownTermsQueryDto,
  ): Promise<UnknownTermDto[]> {
    const rows = await this.unknownTerms.list(query);
    return rows.map(toUnknownTermDto);
  }

  @Get('rag/shadow-metrics')
  @ApiOperation({
    summary: 'Show how shadow RAG retrieval compares with the live decisions.',
    description:
      'Shadow retrieval runs the Local RAG gate for every completed message in the background and compares its claims with what the pipeline decided; it never changes signals. Counters live in process memory since `since`.',
  })
  @ApiOkResponse({ type: RagShadowMetricsDto })
  getRagShadowMetrics(): RagShadowMetricsDto {
    return toRagShadowMetricsDto(this.ragShadow.snapshot);
  }

  @Get('pipeline')
  @ApiOperation({
    summary:
      'Show per-period resolution counts, LLM calls, cache hits, batch sizes, budget waits, fallbacks and node durations.',
    description:
      'Read from the stored understanding runs, so the numbers survive restarts. `llmCallsPerMessage` is the series to watch: it falls as deterministic rules, contracts and the Local RAG corpus decide messages the LLM used to decide.',
  })
  @ApiOkResponse({
    type: PipelineInsightDto,
    example: PIPELINE_INSIGHT_EXAMPLE,
  })
  @ApiErrorResponses({
    badRequest:
      'Invalid period or timestamp, `from` not before `to`, or more than the allowed number of buckets.',
  })
  async getPipeline(
    @Query() query: PipelineInsightsQueryDto,
  ): Promise<PipelineInsightDto> {
    try {
      return await this.pipeline.forRange(query);
    } catch (error) {
      if (error instanceof InvalidPipelineRangeError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  @Get('runs/:rawMessageId')
  @ApiOperation({
    summary:
      'Show how one stored message was understood: path, decision, gate rejection, roles, claims and signals.',
  })
  @ApiParam({
    name: 'rawMessageId',
    format: 'uuid',
    description:
      'Id of a stored message, as returned by `POST /demo/messages`.',
    example: API_EXAMPLE.rawMessageId,
  })
  @ApiOkResponse({ type: MessageRunInsightDto })
  @ApiErrorResponses({
    badRequest: 'The id is not a UUID.',
    notFound: 'No stored message with that id.',
  })
  async getMessageRun(
    @Param('rawMessageId', ParseUUIDPipe) rawMessageId: string,
  ): Promise<MessageRunInsightDto> {
    const insight = await this.messageRuns.forMessage(rawMessageId);
    if (!insight) {
      throw new NotFoundException(`Raw message ${rawMessageId} not found`);
    }
    return insight;
  }

  @Get('runtime')
  @ApiOperation({
    summary:
      'Show which resolution paths are available: LLM and its call budget, Local RAG corpus and auto-resolve, official alert inputs.',
    description:
      'The configuration of this instance plus live counters; useful to tell why a message took the path it took.',
  })
  @ApiOkResponse({ type: RuntimeInsightDto })
  getRuntime(): Promise<RuntimeInsightDto> {
    return this.runtime.snapshot();
  }
}
