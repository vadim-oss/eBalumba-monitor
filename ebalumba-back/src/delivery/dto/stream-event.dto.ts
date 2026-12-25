import { ApiProperty } from '@nestjs/swagger';
import {
  InfoEventStatus,
  InfoHorizon,
  MovementDirection,
  OfficialAlertLevel,
  OfficialAlertType,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import {
  OFFICIAL_ALERT_LEVEL_PROPERTY,
  OFFICIAL_ALERT_TYPE_PROPERTY,
  OfficialActiveAlertDto,
  OfficialAlertCoverageDto,
} from '../../official-alert/dto/official-alert.dto';

const EVENT_ID = {
  format: 'uuid',
  description: 'Id of the changed event.',
} as const;

const EVENT_VERSION = {
  description:
    'Version after the change; ignore a message whose version is not higher than the one you hold.',
  example: 3,
} as const;

/** `data` of a `threat.updated` message. */
export class ThreatUpdatedEventDto {
  @ApiProperty({ ...EVENT_ID, example: API_EXAMPLE.threatEventId })
  eventId: string;

  @ApiProperty(EVENT_VERSION)
  eventVersion: number;

  @ApiProperty({
    enum: ThreatType,
    enumName: 'ThreatType',
    description: 'Hazard type.',
    example: ThreatType.STORM_TORNADO,
  })
  threatType: ThreatType;

  @ApiProperty({
    enum: ThreatStatus,
    enumName: 'ThreatStatus',
    description:
      'Status after the change; current lists hold ACTIVE events only, so STALE and ENDED remove the event from them.',
    example: ThreatStatus.ACTIVE,
  })
  status: ThreatStatus;

  @ApiProperty({
    enum: ThreatScope,
    enumName: 'ThreatScope',
    description: 'Region level of the event.',
    example: ThreatScope.COMMUNITY,
  })
  scopeType: ThreatScope;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Country of the event.',
    example: API_EXAMPLE.countryId,
  })
  countryId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'State of the event.',
    example: API_EXAMPLE.stateId,
  })
  stateId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Community of the event.',
    example: API_EXAMPLE.communityId,
  })
  communityId: string | null;

  @ApiProperty({
    description: 'Event confidence in 0..1 after the change.',
    example: 0.82,
  })
  confidence: number;

  @ApiProperty({
    enum: MovementDirection,
    enumName: 'MovementDirection',
    nullable: true,
    description: 'Compass heading of a moving hazard; null when unknown.',
    example: MovementDirection.EAST,
  })
  movementDirection: MovementDirection | null;
}

/** `data` of an `info.updated` message. */
export class InfoUpdatedEventDto {
  @ApiProperty({ ...EVENT_ID, example: API_EXAMPLE.infoEventId })
  eventId: string;

  @ApiProperty({ ...EVENT_VERSION, example: 1 })
  eventVersion: number;

  @ApiProperty({
    enum: InfoEventStatus,
    enumName: 'InfoEventStatus',
    description: 'Status after the change.',
    example: InfoEventStatus.ACTIVE,
  })
  status: InfoEventStatus;

  @ApiProperty({
    enum: InfoHorizon,
    enumName: 'InfoHorizon',
    description: 'Display horizon of the advisory.',
    example: InfoHorizon.SHORT_LIVED,
  })
  horizon: InfoHorizon;

  @ApiProperty({
    enum: ThreatScope,
    enumName: 'ThreatScope',
    description: 'COUNTRY or STATE.',
    example: ThreatScope.STATE,
  })
  scopeType: ThreatScope;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Country of the advisory.',
    example: API_EXAMPLE.countryId,
  })
  countryId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'State of the advisory; null when country-wide.',
    example: API_EXAMPLE.stateId,
  })
  stateId: string | null;
}

/** `data` of an `official-alert.updated` message. */
export class OfficialAlertUpdatedEventDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Opaque id of the alerted region, as in `GET /official-alerts/current`.',
    example: API_EXAMPLE.officialAlertId,
  })
  id: string;

  @ApiProperty({
    ...OFFICIAL_ALERT_TYPE_PROPERTY,
    description: 'Primary type after the change.',
  })
  alertType: OfficialAlertType;

  @ApiProperty({
    ...OFFICIAL_ALERT_LEVEL_PROPERTY,
    nullable: true,
    description: 'Level after the change; null when the region was cleared.',
  })
  alertLevel: OfficialAlertLevel | null;

  @ApiProperty({
    description: 'At least one alert type is still active.',
    example: true,
  })
  active: boolean;

  @ApiProperty({
    type: [OfficialActiveAlertDto],
    description: 'Every alert type active in the region.',
  })
  activeAlerts: OfficialActiveAlertDto[];

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Ids of every region the alert paints.',
    example: [API_EXAMPLE.stateId, API_EXAMPLE.communityId],
  })
  paintTargetRegionIds: string[];

  @ApiProperty({
    type: [OfficialAlertCoverageDto],
    description: 'The regions the alert paints and why.',
  })
  coverage: OfficialAlertCoverageDto[];

  @ApiProperty({
    description: 'Fill colour of the primary type (hex RGB).',
    example: '#FF6B6B',
  })
  color: string;

  @ApiProperty({
    description: 'Label of the primary type.',
    example: 'Severe weather warning',
  })
  label: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Time of the change.',
    example: API_EXAMPLE.timestamp,
  })
  updatedAt: string;

  @ApiProperty({ ...EVENT_VERSION, example: 2 })
  eventVersion: number;
}
