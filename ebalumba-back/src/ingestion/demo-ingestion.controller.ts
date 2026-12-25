import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { MessageOrigin, SourceType } from '../common/enums';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { API_EXAMPLE } from '../common/swagger/api-examples';
import { SourceService } from '../source/source.service';
import { IngestionService } from './ingestion.service';
import {
  DemoMessageDto,
  DemoMessageEditDto,
  DemoMessageResultDto,
  DemoReprocessResultDto,
} from './dto/demo-message.dto';
import { DemoIngestionEnabledGuard } from './demo-ingestion-enabled.guard';

const DEMO_API_TAG = 'demo';

const RAW_MESSAGE_ID_PARAM = {
  name: 'rawMessageId',
  format: 'uuid',
  description: 'Id of a stored message, as returned by `POST /demo/messages`.',
  example: API_EXAMPLE.rawMessageId,
} as const;

/** Appended to every demo operation: the access model is the same for all. */
const DEMO_ACCESS_NOTE =
  'This endpoint is anonymous and not rate-limited in every environment, and it runs the full pipeline (LLM budget, SSE to every connected client). It is intended for demos and local stacks; `DEMO_INGESTION_ENABLED=false` turns the `demo` group off (404), or put it behind a reverse proxy rule or a network rule in any shared deployment.';

/**
 * Feeds messages into the same ingestion path the source adapters use, so the
 * whole pipeline can be exercised without a live source. Messages enter with
 * BULK origin, and so do edits and reprocessing requests sent here: they use
 * the bulk LLM budget and are not dropped by the freshness window. Every
 * route answers 404 when `DEMO_INGESTION_ENABLED` is false.
 */
@ApiTags(DEMO_API_TAG)
@Controller({ path: 'demo/messages', version: '1' })
@UseGuards(DemoIngestionEnabledGuard)
export class DemoIngestionController {
  constructor(
    private readonly ingestion: IngestionService,
    private readonly sources: SourceService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ingest a message on behalf of a seeded source and process it.',
    description: `Answers after the pipeline ran, so \`processingStatus\` is final and \`GET /insights/runs/{rawMessageId}\` shows how the message was understood. Posting an \`externalMessageId\` the source already has is treated as an edit of that message. ${DEMO_ACCESS_NOTE}`,
  })
  @ApiOkResponse({ type: DemoMessageResultDto })
  @ApiErrorResponses({
    badRequest:
      'A required field is missing, too long, or `publishedAt` is not ISO 8601 or lies more than 5 minutes in the future.',
    notFound: 'No HTTP_API source with that external id.',
  })
  async ingest(@Body() body: DemoMessageDto): Promise<DemoMessageResultDto> {
    const source = await this.sources.findByExternalId(
      SourceType.HTTP_API,
      body.sourceExternalId,
    );
    if (!source) {
      throw new NotFoundException(`Source ${body.sourceExternalId} not found`);
    }
    const raw = await this.ingestion.handleIncoming({
      sourceId: source.id,
      externalMessageId: body.externalMessageId,
      publishedAt: body.publishedAt ? new Date(body.publishedAt) : new Date(),
      text: body.text,
      replyToExternalMessageId: body.replyToExternalMessageId,
      origin: MessageOrigin.BULK,
      repostIsEdit: true,
    });
    return {
      rawMessageId: raw.id,
      sourceExternalId: body.sourceExternalId,
      externalMessageId: raw.externalMessageId,
      processingStatus: raw.processingStatus,
    };
  }

  @Patch(':rawMessageId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Edit a stored message as its source would, retracting its signals and processing the new text.',
    description: `Signals of the old text are retracted (their events lose that evidence and may end); the new text then runs through the pipeline as a BULK message. A message that already has replies keeps the new text without retraction or reprocessing. ${DEMO_ACCESS_NOTE}`,
  })
  @ApiParam(RAW_MESSAGE_ID_PARAM)
  @ApiOkResponse({ type: DemoReprocessResultDto })
  @ApiErrorResponses({
    badRequest: 'The id is not a UUID, or the text is missing or too long.',
    notFound: 'No stored message with that id.',
  })
  async edit(
    @Param('rawMessageId', ParseUUIDPipe) rawMessageId: string,
    @Body() body: DemoMessageEditDto,
  ): Promise<DemoReprocessResultDto> {
    const raw = await this.ingestion.editStored(rawMessageId, body.text);
    if (!raw) {
      throw new NotFoundException(`Raw message ${rawMessageId} not found`);
    }
    return { rawMessageId: raw.id, processingStatus: raw.processingStatus };
  }

  @Post(':rawMessageId/reprocess')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Run a stored message through the pipeline again.',
    description: `The signals of the previous run are retracted and the message is understood again with the current seeds, rules and RAG corpus. ${DEMO_ACCESS_NOTE}`,
  })
  @ApiParam(RAW_MESSAGE_ID_PARAM)
  @ApiOkResponse({ type: DemoReprocessResultDto })
  @ApiErrorResponses({
    badRequest: 'The id is not a UUID.',
    notFound: 'No stored message with that id.',
  })
  async reprocess(
    @Param('rawMessageId', ParseUUIDPipe) rawMessageId: string,
  ): Promise<DemoReprocessResultDto> {
    const result = await this.ingestion.reprocessStored(rawMessageId);
    if (!result) {
      throw new NotFoundException(`Raw message ${rawMessageId} not found`);
    }
    return result;
  }
}
