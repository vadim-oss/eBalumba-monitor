import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID, ValidateIf } from 'class-validator';
import { LocationMode, Platform } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import type { Installation } from '../entities/installation.entity';

const PLATFORM = {
  enum: Platform,
  enumName: 'Platform',
  description: 'Client platform; defaults to ANDROID.',
  example: Platform.ANDROID,
} as const;

const LOCATION_MODE = {
  enum: LocationMode,
  enumName: 'LocationMode',
  description:
    'How the client picks the current community: MANUAL (the user chooses), DETECT_ON_REQUEST (one location fix when asked), FOLLOW_LOCATION (travel mode, updated while the app runs).',
  example: LocationMode.MANUAL,
} as const;

const STATE_ID = {
  type: String,
  format: 'uuid',
  description: 'Selected state; the client shows its hazards on the overview.',
  example: API_EXAMPLE.stateId,
} as const;

export class CreateInstallationDto {
  @ApiPropertyOptional(PLATFORM)
  @IsOptional()
  @IsEnum(Platform)
  platform?: Platform;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'Home community (a COMMUNITY region id).',
    example: API_EXAMPLE.communityId,
  })
  @IsOptional()
  @IsUUID()
  homeCommunityId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'Current community; defaults to the home community.',
    example: API_EXAMPLE.communityId,
  })
  @IsOptional()
  @IsUUID()
  currentCommunityId?: string;

  @ApiPropertyOptional(STATE_ID)
  @IsOptional()
  @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({ ...LOCATION_MODE, default: LocationMode.MANUAL })
  @IsOptional()
  @IsEnum(LocationMode)
  locationMode?: LocationMode;
}

export class LocationUpdateDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Installation to update.',
    example: API_EXAMPLE.installationId,
  })
  @IsUUID()
  installationId: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'New home community; null clears it, absent keeps it.',
    example: API_EXAMPLE.communityId,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  homeCommunityId?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'New current community; null clears it, absent keeps it.',
    example: API_EXAMPLE.communityId,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  currentCommunityId?: string | null;

  @ApiPropertyOptional({
    ...STATE_ID,
    nullable: true,
    description:
      'New selected state; the client shows its hazards on the overview. null clears it, absent keeps it.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  stateId?: string | null;

  @ApiPropertyOptional(LOCATION_MODE)
  @IsOptional()
  @IsEnum(LocationMode)
  locationMode?: LocationMode;
}

export class InstallationDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Installation id; the client stores it and sends it with location and preference calls. It is the only client identity: anyone holding it can update the installation and its preferences.',
    example: API_EXAMPLE.installationId,
  })
  id: string;

  @ApiProperty(PLATFORM)
  platform: Platform;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Home community.',
    example: API_EXAMPLE.communityId,
  })
  homeCommunityId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'Current community.',
    example: API_EXAMPLE.communityId,
  })
  currentCommunityId: string | null;

  @ApiProperty({ ...STATE_ID, nullable: true })
  stateId: string | null;

  @ApiProperty(LOCATION_MODE)
  locationMode: LocationMode;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Registration time.',
    example: API_EXAMPLE.timestamp,
  })
  createdAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Last location update; null until the first one.',
    example: API_EXAMPLE.laterTimestamp,
  })
  lastSeenAt: Date | null;
}

export function toInstallationDto(installation: Installation): InstallationDto {
  return {
    id: installation.id,
    platform: installation.platform,
    homeCommunityId: installation.homeCommunityId,
    currentCommunityId: installation.currentCommunityId,
    stateId: installation.stateId,
    locationMode: installation.locationMode,
    createdAt: installation.createdAt,
    lastSeenAt: installation.lastSeenAt,
  };
}
