import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import {
  OFFICIAL_ALERT_LEVEL_PROPERTY,
  OFFICIAL_ALERT_TYPE_PROPERTY,
} from './official-alert.dto';

/**
 * One item of the webhook body. Documentation only: the controller verifies
 * the signature over the raw bytes and the provider parses them with
 * `officialAlertWebhookPayloadSchema`.
 */
export class OfficialAlertWebhookChangeDto {
  @ApiProperty({
    maxLength: 64,
    description:
      'Official region code of a seeded region (state, district or community).',
    example: 'LAKESHIRE',
  })
  regionCode: string;

  @ApiProperty(OFFICIAL_ALERT_TYPE_PROPERTY)
  alertType: OfficialAlertType;

  @ApiPropertyOptional({
    ...OFFICIAL_ALERT_LEVEL_PROPERTY,
    nullable: true,
    description:
      'Level of the alert; required when `active` is true, ignored when it is false.',
  })
  level?: OfficialAlertLevel | null;

  @ApiProperty({
    description:
      'True turns this alert type on (or changes its level) in the region; false clears it.',
    example: true,
  })
  active: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description:
      'When the change happened at the provider (ISO 8601 with offset); the changes of one request are applied in this order, and it becomes the `lastUpdate` of the alert.',
    example: API_EXAMPLE.timestamp,
  })
  occurredAt: string;
}

export class OfficialAlertWebhookResultDto {
  @ApiProperty({
    type: [String],
    description:
      'Region codes whose state changed; each change is also published as `official-alert.updated` on the stream.',
    example: ['LAKESHIRE'],
  })
  changedRegionCodes: string[];

  @ApiProperty({
    type: [String],
    description: 'Region codes of the body that match no seeded region.',
    example: [],
  })
  skippedRegionCodes: string[];
}
