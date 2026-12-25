import { ApiProperty } from '@nestjs/swagger';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import {
  OFFICIAL_ALERT_LEVEL_PROPERTY,
  OFFICIAL_ALERT_TYPE_PROPERTY,
  OfficialActiveAlertDto,
  OfficialAlertTypeDto,
} from './official-alert.dto';

export class OfficialAlertTreeNodeDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Opaque, stable id of the alerted region; the same id as in `GET /official-alerts/current`.',
    example: API_EXAMPLE.officialAlertId,
  })
  id: string;

  @ApiProperty({ description: 'Region name.', example: 'Lakeshire' })
  regionName: string;

  @ApiProperty({
    ...OFFICIAL_ALERT_TYPE_PROPERTY,
    description: 'Primary type (highest priority among `activeAlerts`).',
  })
  alertType: OfficialAlertType;

  @ApiProperty({
    ...OFFICIAL_ALERT_LEVEL_PROPERTY,
    nullable: true,
    description:
      'RED when any active alert is RED, else YELLOW; null when inactive.',
  })
  alertLevel: OfficialAlertLevel | null;

  @ApiProperty({
    description: 'At least one alert type is active.',
    example: true,
  })
  active: boolean;

  @ApiProperty({
    type: [OfficialActiveAlertDto],
    description: 'Every alert type active in the region.',
  })
  activeAlerts: OfficialActiveAlertDto[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Last change of the region state.',
    example: API_EXAMPLE.timestamp,
  })
  updatedAt: string;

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
    type: [String],
    description:
      'Names of the regions that receive the fill: the region itself, the communities it covers and the state used for the overview.',
    example: ['Lakeshire', 'Lakeshire Harbour', 'Willowbank'],
  })
  paintTargetRegionNames: string[];

  @ApiProperty({ description: 'Grows with every change.', example: 2 })
  version: number;

  @ApiProperty({
    type: () => [OfficialAlertTreeNodeDto],
    description:
      'Alerts of the regions directly below this one (state > district > community).',
  })
  children: OfficialAlertTreeNodeDto[];
}

export class OfficialAlertTreeDto {
  @ApiProperty({
    type: [OfficialAlertTreeNodeDto],
    description:
      'Root alerts ordered by region name; an alert whose parent region has none becomes a root.',
  })
  alerts: OfficialAlertTreeNodeDto[];

  @ApiProperty({
    type: [OfficialAlertTypeDto],
    description:
      'Every official alert type with its colour, label and priority.',
  })
  catalog: OfficialAlertTypeDto[];
}
