import { Controller, Headers, MessageEvent, Sse } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { API_EXAMPLE } from '../common/swagger/api-examples';
import {
  InfoUpdatedEventDto,
  OfficialAlertUpdatedEventDto,
  ThreatUpdatedEventDto,
} from './dto/stream-event.dto';
import { SseService } from './sse.service';

const STREAM_DESCRIPTION = [
  'A `text/event-stream` that stays open; every message has `id`, `event` and a JSON `data` line. The `data` schemas are listed under Schemas. Events:',
  `- \`threat.updated\`: a hazard event was created or changed; \`data\` is the \`ThreatUpdatedEventDto\` schema, \`id\` is \`<eventId>:<eventVersion>\`.`,
  `- \`info.updated\`: an advisory was created, changed or expired; \`data\` is the \`InfoUpdatedEventDto\` schema, \`id\` is \`<eventId>:<eventVersion>\`.`,
  `- \`official-alert.updated\`: the official alert state of a region changed; \`data\` is the \`OfficialAlertUpdatedEventDto\` schema, \`id\` is \`<id>:<eventVersion>\`.`,
  '- `heartbeat`: every 25 seconds with `data: {}` and `id` `hb:<epoch ms>`, so proxies keep the connection open.',
  '',
  'The stream does not replay missed messages: after (re)connecting, a client loads `GET /threats/current`, `GET /info/current` and `GET /official-alerts/current` and then applies stream messages whose version is higher than the one it holds.',
].join('\n');

const STREAM_EXAMPLE = [
  `id: ${API_EXAMPLE.threatEventId}:3`,
  'event: threat.updated',
  `data: {"eventId":"${API_EXAMPLE.threatEventId}","eventVersion":3,"threatType":"STORM_TORNADO","status":"ACTIVE","scopeType":"COMMUNITY","countryId":"${API_EXAMPLE.countryId}","stateId":"${API_EXAMPLE.stateId}","communityId":"${API_EXAMPLE.communityId}","confidence":0.82,"movementDirection":"EAST"}`,
  '',
  'id: hb:1791288000000',
  'event: heartbeat',
  'data: {}',
  '',
].join('\n');

@ApiTags('stream')
@ApiExtraModels(
  ThreatUpdatedEventDto,
  InfoUpdatedEventDto,
  OfficialAlertUpdatedEventDto,
)
@Controller({ path: 'stream', version: '1' })
export class StreamController {
  constructor(private readonly sse: SseService) {}

  @Sse()
  @ApiOperation({
    summary:
      'Follow hazard, advisory and official alert changes as server-sent events.',
    description: STREAM_DESCRIPTION,
  })
  @ApiProduces('text/event-stream')
  @ApiHeader({
    name: 'last-event-id',
    required: false,
    description:
      'Sent by EventSource clients when they reconnect; counted as a reconnect in the stream statistics (messages are not replayed).',
    example: `${API_EXAMPLE.threatEventId}:3`,
  })
  @ApiOkResponse({
    description: 'An open event stream.',
    content: {
      'text/event-stream': {
        schema: { type: 'string' },
        example: STREAM_EXAMPLE,
      },
    },
  })
  stream(
    @Headers('last-event-id') lastEventId?: string,
  ): Observable<MessageEvent> {
    return this.sse.stream(lastEventId);
  }
}
