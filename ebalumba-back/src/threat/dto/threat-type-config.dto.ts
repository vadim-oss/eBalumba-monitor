import { ApiProperty } from '@nestjs/swagger';
import { ThreatType } from '../../common/enums';
import { HAZARD_SOUND_CLASSES } from '../../database/seed/threat-type-seed.loader';

/** One hazard type of the catalogue, seeded from `seeds/threat-types.json`. */
export class ThreatTypeConfigDto {
  @ApiProperty({
    enum: ThreatType,
    enumName: 'ThreatType',
    description: 'Hazard type.',
    example: ThreatType.STORM_TORNADO,
  })
  id: ThreatType;

  @ApiProperty({
    description: 'Same value as `id`, kept as a plain string code.',
    example: 'STORM_TORNADO',
  })
  code: string;

  @ApiProperty({
    enum: ThreatType,
    enumName: 'ThreatType',
    nullable: true,
    description: 'Family root of a sub-type; null for roots and flat types.',
    example: ThreatType.STORM,
  })
  parent: ThreatType | null;

  @ApiProperty({ description: 'Display label.', example: 'Tornado' })
  displayName: string;

  @ApiProperty({
    description: 'Hazard name used in spoken announcements.',
    example: 'tornado',
  })
  speechLabel: string;

  @ApiProperty({
    description: 'Material icon name the client renders.',
    example: 'tornado',
  })
  icon: string;

  @ApiProperty({
    description: 'Map colour (hex RGB).',
    example: '#16A085',
  })
  mapColor: string;

  @ApiProperty({
    enum: HAZARD_SOUND_CLASSES,
    enumName: 'HazardSoundClass',
    description: 'Notification class the client announces new events with.',
    example: 'hazard_alarm',
  })
  defaultSound: string;

  @ApiProperty({
    description:
      'Minutes without new evidence after which an event of this type expires.',
    example: 45,
  })
  defaultTtlMinutes: number;

  @ApiProperty({
    description:
      'Severity rank, higher is more severe; the catalogue is returned highest first.',
    example: 88,
  })
  severity: number;
}
