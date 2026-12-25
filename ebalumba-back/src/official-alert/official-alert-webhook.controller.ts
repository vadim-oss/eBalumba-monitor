import {
  applyDecorators,
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import {
  ApiBody,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { API_EXAMPLE } from '../common/swagger/api-examples';
import {
  OfficialAlertWebhookChangeDto,
  OfficialAlertWebhookResultDto,
} from './dto/official-alert-webhook.dto';
import { OFFICIAL_ALERTS_API_TAG } from './official-alert.controller';
import {
  OFFICIAL_ALERT_WEBHOOK_SIGNATURE_HEADER,
  OFFICIAL_ALERT_WEBHOOK_TIMESTAMP_HEADER,
} from './providers/official-alert-webhook-signature';
import { OFFICIAL_ALERT_WEBHOOK_MAX_ITEMS } from './providers/official-alert-webhook.schema';
import { WebhookOfficialAlertProvider } from './providers/webhook-official-alert.provider';

const SIGNING_RECIPE = [
  'Lets an external alerting system report official alert changes.',
  'Open with `OFFICIAL_ALERT_PROVIDER=webhook`, or with `OFFICIAL_ALERT_PROVIDER=demo` once `OFFICIAL_ALERT_WEBHOOK_SECRET` is set; otherwise it answers 404.',
  '',
  `The body is a JSON array of 1 to ${OFFICIAL_ALERT_WEBHOOK_MAX_ITEMS} changes. To sign a request:`,
  '1. `timestamp` = the current Unix time in seconds, sent as `x-timestamp`.',
  '2. `signature` = hex HMAC-SHA256 with key `OFFICIAL_ALERT_WEBHOOK_SECRET` over the string `${timestamp}.${rawBody}` (the exact bytes sent as the body), sent as `x-signature` (an optional `sha256=` prefix is accepted).',
  '3. The server recomputes the signature over the raw body, compares in constant time and rejects a timestamp more than five minutes from its clock (replay window).',
  '',
  'Example: `printf \'%s.%s\' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$SECRET"`.',
].join('\n');

const BODY_EXAMPLES = {
  raise: {
    summary: 'Severe weather RED in Lakeshire',
    value: [
      {
        regionCode: 'LAKESHIRE',
        alertType: 'SEVERE_WEATHER',
        level: 'RED',
        active: true,
        occurredAt: API_EXAMPLE.timestamp,
      },
    ],
  },
  clear: {
    summary: 'Flood warning cleared in Eastmarch',
    value: [
      {
        regionCode: 'EASTMARCH',
        alertType: 'FLOOD',
        active: false,
        occurredAt: API_EXAMPLE.laterTimestamp,
      },
    ],
  },
};

/** The two signature headers every delivery must carry. */
function ApiWebhookSignatureHeaders(): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiHeader({
      name: OFFICIAL_ALERT_WEBHOOK_SIGNATURE_HEADER,
      required: true,
      description:
        'Hex HMAC-SHA256 of `${x-timestamp}.${rawBody}` keyed with `OFFICIAL_ALERT_WEBHOOK_SECRET`.',
      example:
        '3c5f0e7a9b1d2c4e6f8a0b2c4d6e8f0a1b3c5d7e9f1a2b4c6d8e0f2a4b6c8d0e',
    }),
    ApiHeader({
      name: OFFICIAL_ALERT_WEBHOOK_TIMESTAMP_HEADER,
      required: true,
      description:
        'Unix time in seconds when the request was signed; must be within five minutes of the server clock.',
      example: String(Date.parse(API_EXAMPLE.timestamp) / 1000),
    }),
  );
}

@ApiTags(OFFICIAL_ALERTS_API_TAG)
@Controller({ path: 'official-alerts', version: '1' })
export class OfficialAlertWebhookController {
  constructor(private readonly webhook: WebhookOfficialAlertProvider) {}

  @Post('webhook')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Receive signed official alert changes from an external alerting system.',
    description: SIGNING_RECIPE,
  })
  @ApiWebhookSignatureHeaders()
  @ApiBody({
    type: [OfficialAlertWebhookChangeDto],
    description: 'The changes, signed as raw bytes.',
    examples: BODY_EXAMPLES,
  })
  @ApiOkResponse({ type: OfficialAlertWebhookResultDto })
  @ApiErrorResponses({
    badRequest:
      'The raw body is missing, not valid JSON or not a valid change list (for example `level` missing on an active change, or a `regionCode` of the country instead of a state, district or community).',
    unauthorized:
      'Missing or malformed headers, a stale timestamp or a signature that does not match.',
    notFound: 'The webhook provider is not enabled.',
  })
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers(OFFICIAL_ALERT_WEBHOOK_SIGNATURE_HEADER) signature?: string,
    @Headers(OFFICIAL_ALERT_WEBHOOK_TIMESTAMP_HEADER) timestamp?: string,
  ): Promise<OfficialAlertWebhookResultDto> {
    const rawBody = request.rawBody;
    if (!rawBody) {
      throw new BadRequestException('Raw request body is missing');
    }
    const outcome = await this.webhook.receive({
      rawBody: rawBody.toString('utf8'),
      signature,
      timestamp,
    });
    switch (outcome.status) {
      case 'disabled':
        throw new NotFoundException(
          'The webhook official alert provider is not enabled',
        );
      case 'unauthorized':
        throw new UnauthorizedException('Invalid webhook signature');
      case 'invalid':
        throw new BadRequestException(outcome.message);
      case 'accepted':
        return {
          changedRegionCodes: outcome.changedRegionCodes,
          skippedRegionCodes: outcome.skippedRegionCodes,
        };
    }
  }
}
