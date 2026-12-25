import { ApiProperty } from '@nestjs/swagger';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import { OfficialAlertCoverageMode } from '../official-alert-coverage';

export const OFFICIAL_ALERT_TYPE_PROPERTY = {
  enum: OfficialAlertType,
  enumName: 'OfficialAlertType',
  description: 'Official alert type.',
  example: OfficialAlertType.SEVERE_WEATHER,
} as const;

export const OFFICIAL_ALERT_LEVEL_PROPERTY = {
  enum: OfficialAlertLevel,
  enumName: 'OfficialAlertLevel',
  description:
    'RED: the hazard affects the region itself; YELLOW: a warning for the region.',
  example: OfficialAlertLevel.RED,
} as const;

export class OfficialActiveAlertDto {
  @ApiProperty(OFFICIAL_ALERT_TYPE_PROPERTY)
  type: OfficialAlertType;

  @ApiProperty(OFFICIAL_ALERT_LEVEL_PROPERTY)
  alertLevel: OfficialAlertLevel;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Time of the provider event that set the current level.',
    example: API_EXAMPLE.timestamp,
  })
  lastUpdate: string | null;
}

export class OfficialAlertCoverageDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Region the alert paints.',
    example: API_EXAMPLE.communityId,
  })
  regionId: string;

  @ApiProperty({
    enum: OfficialAlertCoverageMode,
    enumName: 'OfficialAlertCoverageMode',
    description:
      'Why the region is painted: DIRECT (the alert is for this region), INHERITED_STATE or INHERITED_DISTRICT (a community painted by the alert of its state or district), OVERVIEW_STATE (a state tinted because an alert is active inside it).',
    example: OfficialAlertCoverageMode.INHERITED_STATE,
  })
  mode: OfficialAlertCoverageMode;
}

export class OfficialAlertDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Opaque, stable id of the alerted region (derived from its official region code).',
    example: API_EXAMPLE.officialAlertId,
  })
  id: string;

  @ApiProperty({
    ...OFFICIAL_ALERT_TYPE_PROPERTY,
    description:
      'Primary type: the highest-priority type among `activeAlerts` regardless of level (UNKNOWN when none is active); it picks the fill.',
  })
  alertType: OfficialAlertType;

  @ApiProperty({
    ...OFFICIAL_ALERT_LEVEL_PROPERTY,
    nullable: true,
    description:
      'RED when any active alert is RED, else YELLOW; null when the region has no active alert.',
  })
  alertLevel: OfficialAlertLevel | null;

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
    description: 'At least one alert type is active in the region.',
    example: true,
  })
  active: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Last change of the region state.',
    example: API_EXAMPLE.timestamp,
  })
  updatedAt: string;

  @ApiProperty({
    description:
      'Grows with every change; SSE `official-alert.updated` carries it as `eventVersion`.',
    example: 2,
  })
  version: number;

  @ApiProperty({
    type: [OfficialActiveAlertDto],
    description: 'Every alert type active in the region at the same time.',
  })
  activeAlerts: OfficialActiveAlertDto[];

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Ids of every region in `coverage`, for a quick lookup.',
    example: [API_EXAMPLE.stateId, API_EXAMPLE.communityId],
  })
  paintTargetRegionIds: string[];

  @ApiProperty({
    type: [OfficialAlertCoverageDto],
    description: 'The regions this alert paints and why.',
  })
  coverage: OfficialAlertCoverageDto[];
}

export class OfficialAlertTypeDto {
  @ApiProperty(OFFICIAL_ALERT_TYPE_PROPERTY)
  type: OfficialAlertType;

  @ApiProperty({
    description: 'Fill colour (hex RGB).',
    example: '#FF6B6B',
  })
  color: string;

  @ApiProperty({
    description: 'Display label.',
    example: 'Severe weather warning',
  })
  label: string;

  @ApiProperty({
    description:
      'Rank used to pick the primary type of a region with several active alerts; 0 is the highest priority.',
    example: 2,
  })
  priority: number;
}

export class OfficialAlertsCurrentDto {
  @ApiProperty({
    type: [OfficialAlertDto],
    description:
      'One entry per region that has official alert state, ordered by region name; a cleared region stays with `active: false`.',
  })
  alerts: OfficialAlertDto[];

  @ApiProperty({
    type: [OfficialAlertTypeDto],
    description:
      'Every official alert type with its colour, label and priority.',
  })
  catalog: OfficialAlertTypeDto[];
}
