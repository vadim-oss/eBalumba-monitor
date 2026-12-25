import { ApiProperty } from '@nestjs/swagger';
import {
  MovementDirection,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import { HAZARD_SOUND_CLASSES } from '../../database/seed/threat-type-seed.loader';
import { GeoJsonPointDto } from '../../geo/dto/geojson.dto';

const NULLABLE_ID = { type: String, format: 'uuid', nullable: true } as const;
const NULLABLE_NAME = { type: String, nullable: true } as const;

export class ThreatEventRegionDto {
  @ApiProperty({
    ...NULLABLE_ID,
    description: 'Country of the event.',
    example: API_EXAMPLE.countryId,
  })
  countryId: string | null;

  @ApiProperty({
    ...NULLABLE_NAME,
    description: 'Country name.',
    example: 'Arcadia',
  })
  countryName: string | null;

  @ApiProperty({
    ...NULLABLE_ID,
    description: 'State of the event; null for a country-wide event.',
    example: API_EXAMPLE.stateId,
  })
  stateId: string | null;

  @ApiProperty({
    ...NULLABLE_NAME,
    description: 'State name.',
    example: 'Lakeshire',
  })
  stateName: string | null;

  @ApiProperty({
    ...NULLABLE_ID,
    description: 'Community of the event; null for a wider scope.',
    example: API_EXAMPLE.communityId,
  })
  communityId: string | null;

  @ApiProperty({
    ...NULLABLE_NAME,
    description: 'Community name.',
    example: 'Lakeshire Harbour',
  })
  communityName: string | null;

  @ApiProperty({
    ...NULLABLE_NAME,
    description:
      'Name of the community centre settlement; clients show "centre (community)" when it differs from the community name.',
    example: 'Lakeshire Harbour',
  })
  communityCenterName: string | null;

  @ApiProperty({
    ...NULLABLE_ID,
    description: 'District of the event, when it is known.',
    example: API_EXAMPLE.districtId,
  })
  districtId: string | null;

  @ApiProperty({
    ...NULLABLE_NAME,
    description: 'District name.',
    example: 'Harbour District',
  })
  districtName: string | null;
}

export class ThreatDisplayDto {
  @ApiProperty({
    description: 'Label of the hazard type from the catalogue.',
    example: 'Tornado',
  })
  title: string;

  @ApiProperty({
    description: 'Material icon name the client renders.',
    example: 'tornado',
  })
  icon: string;

  @ApiProperty({
    description: 'Map colour of the hazard type (hex RGB).',
    example: '#16A085',
  })
  color: string;

  @ApiProperty({
    description: 'Hazard name used in spoken announcements.',
    example: 'tornado',
  })
  speechLabel: string;

  @ApiProperty({
    enum: HAZARD_SOUND_CLASSES,
    enumName: 'HazardSoundClass',
    description:
      'Notification class the client announces with: `hazard_alarm` (highest importance), `hazard_alert` (with sound) or `hazard_silent`.',
    example: 'hazard_alarm',
  })
  sound: string;
}

export class ThreatEventDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Event id; stable across versions.',
    example: API_EXAMPLE.threatEventId,
  })
  id: string;

  @ApiProperty({
    description:
      'Grows with every change a user can see; clients keep the highest version they received.',
    example: 3,
  })
  version: number;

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
      'ACTIVE while evidence holds; STALE when the TTL passes without new evidence; ENDED after an all-clear, an END signal or a retraction.',
    example: ThreatStatus.ACTIVE,
  })
  status: ThreatStatus;

  @ApiProperty({
    enum: ThreatScope,
    enumName: 'ThreatScope',
    description: 'Most specific region level the event is placed at.',
    example: ThreatScope.COMMUNITY,
  })
  scopeType: ThreatScope;

  @ApiProperty({
    description:
      'Deterministic confidence in 0..1: 1 - product of (1 - c) over the confidences of its evidence signals.',
    example: 0.82,
  })
  confidence: number;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'First evidence.',
    example: API_EXAMPLE.timestamp,
  })
  startedAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Latest evidence.',
    example: API_EXAMPLE.laterTimestamp,
  })
  lastEvidenceAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the event ended; null while it is active.',
    example: null,
  })
  endedAt: Date | null;

  @ApiProperty({
    type: ThreatEventRegionDto,
    description: 'Where the event is placed, with names for display.',
  })
  region: ThreatEventRegionDto;

  @ApiProperty({
    type: GeoJsonPointDto,
    nullable: true,
    description:
      'Marker position for an event without a community (district centre, or the centre of a city-state); null when the client places the marker on the community centre.',
  })
  markerPoint: GeoJsonPointDto | null;

  @ApiProperty({
    type: ThreatDisplayDto,
    description: 'How the client shows and announces the hazard type.',
  })
  display: ThreatDisplayDto;

  @ApiProperty({
    enum: MovementDirection,
    enumName: 'MovementDirection',
    nullable: true,
    description:
      'Compass heading of a moving hazard (a storm cell travelling from Westhaven toward Lakeshire); null when not moving or unknown.',
    example: MovementDirection.EAST,
  })
  movementDirection: MovementDirection | null;
}
