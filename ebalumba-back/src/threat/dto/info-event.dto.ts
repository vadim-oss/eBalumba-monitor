import { ApiProperty } from '@nestjs/swagger';
import {
  InfoEventStatus,
  InfoHorizon,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';

export class InfoEventRegionDto {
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
    nullable: true,
    description: 'Country name.',
    example: 'Arcadia',
  })
  countryName: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'State of the advisory; null when it covers the country.',
    example: API_EXAMPLE.stateId,
  })
  stateId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'State name.',
    example: 'Lakeshire',
  })
  stateName: string | null;
}

export class InfoEventItemDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Signal this item was built from.',
    example: API_EXAMPLE.signalId,
  })
  signalId: string;

  @ApiProperty({
    enum: ThreatType,
    enumName: 'ThreatType',
    nullable: true,
    description: 'Hazard the advisory is about, when it names one.',
    example: ThreatType.STORM_WIND,
  })
  threatType: ThreatType | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Start of the forecast window, when the text gives one.',
    example: API_EXAMPLE.timestamp,
  })
  forecastFrom: Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'End of the forecast window ("for the next 6 hours", "until 18:00").',
    example: '2026-10-06T18:00:00.000Z',
  })
  forecastTo: Date | null;

  @ApiProperty({
    description: 'Confidence of the signal in 0..1.',
    example: 0.9,
  })
  confidence: number;

  @ApiProperty({
    type: [String],
    description: 'Named storm systems the text mentions (metadata only).',
    example: ['Storm Ada'],
  })
  mentionedModels: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The part of the source message that carries the advisory.',
    example:
      'Weather service issued an advisory for high winds in Lakeshire for the next 6 hours',
  })
  evidenceText: string | null;
}

export class InfoEventDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Event id; stable across versions.',
    example: API_EXAMPLE.infoEventId,
  })
  id: string;

  @ApiProperty({
    description: 'Grows with every change a user can see.',
    example: 1,
  })
  version: number;

  @ApiProperty({
    enum: InfoEventStatus,
    enumName: 'InfoEventStatus',
    description: 'ACTIVE until `expiresAt` passes.',
    example: InfoEventStatus.ACTIVE,
  })
  status: InfoEventStatus;

  @ApiProperty({
    enum: InfoHorizon,
    enumName: 'InfoHorizon',
    description:
      'How long the advisory stays on display: SHORT_LIVED (hours) or LONG_LIVED (a day or more).',
    example: InfoHorizon.SHORT_LIVED,
  })
  horizon: InfoHorizon;

  @ApiProperty({
    enum: ThreatScope,
    enumName: 'ThreatScope',
    description: 'COUNTRY or STATE: advisories are never placed lower.',
    example: ThreatScope.STATE,
  })
  scopeType: ThreatScope;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'One-line summary for the list.',
    example: 'High winds advisory for Lakeshire',
  })
  summary: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Latest evidence.',
    example: API_EXAMPLE.timestamp,
  })
  lastEvidenceAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the advisory leaves the display.',
    example: '2026-10-06T18:00:00.000Z',
  })
  expiresAt: Date;

  @ApiProperty({
    type: InfoEventRegionDto,
    description: 'Where the advisory applies, with names for display.',
  })
  region: InfoEventRegionDto;

  @ApiProperty({
    type: [InfoEventItemDto],
    description: 'The signals merged into this advisory, oldest first.',
  })
  items: InfoEventItemDto[];
}
