import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { OfficialAlertLevel, SignalKind, ThreatType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import { PREFERENCE_SIGNAL_KINDS } from '../preference-defaults';

const INSTALLATION_ID = {
  format: 'uuid',
  description:
    'Installation the preferences belong to. The id is the only client identity: anyone holding it can read and change these preferences.',
  example: API_EXAMPLE.installationId,
} as const;

const SOUND = {
  description: 'Play the notification sound.',
  example: true,
} as const;

const SPEECH = {
  description: 'Read the announcement aloud (text-to-speech).',
  example: false,
} as const;

export class PreferencesQueryDto {
  @ApiProperty(INSTALLATION_ID)
  @IsUUID()
  installationId: string;
}

export class ThreatTypePreferenceDto {
  @ApiProperty({
    enum: ThreatType,
    enumName: 'ThreatType',
    description: 'Hazard type the preference applies to.',
    example: ThreatType.STORM_TORNADO,
  })
  @IsEnum(ThreatType)
  threatType: ThreatType;

  @ApiProperty({
    description: 'Show events of this type on the map and in the list.',
    example: true,
  })
  @IsBoolean()
  displayEnabled: boolean;

  @ApiProperty(SOUND)
  @IsBoolean()
  soundEnabled: boolean;

  @ApiProperty({ ...SPEECH, example: true })
  @IsBoolean()
  textToSpeech: boolean;
}

export class OfficialAlertLevelPreferenceDto {
  @ApiProperty({
    enum: OfficialAlertLevel,
    enumName: 'OfficialAlertLevel',
    description: 'Official alert level the preference applies to.',
    example: OfficialAlertLevel.RED,
  })
  @IsEnum(OfficialAlertLevel)
  alertLevel: OfficialAlertLevel;

  @ApiProperty(SOUND)
  @IsBoolean()
  soundEnabled: boolean;

  @ApiProperty({ ...SPEECH, example: true })
  @IsBoolean()
  textToSpeech: boolean;
}

export class SignalKindPreferenceDto {
  @ApiProperty({
    enum: PREFERENCE_SIGNAL_KINDS,
    enumName: 'PreferenceSignalKind',
    description:
      'Signal kind the preference applies to: only INFO (advisories); hazard signals use `threatTypes`. Any other value is rejected with 400.',
    example: SignalKind.INFO,
  })
  @IsIn(PREFERENCE_SIGNAL_KINDS)
  signalKind: SignalKind;

  @ApiProperty({
    description: 'Show informational events of this kind.',
    example: true,
  })
  @IsBoolean()
  displayEnabled: boolean;

  @ApiProperty(SPEECH)
  @IsBoolean()
  textToSpeech: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty(INSTALLATION_ID)
  @IsUUID()
  installationId: string;

  @ApiPropertyOptional({
    type: [OfficialAlertLevelPreferenceDto],
    description:
      'Replaces every official alert level preference, one entry per level; absent keeps them.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique((item: OfficialAlertLevelPreferenceDto) => item.alertLevel)
  @ValidateNested({ each: true })
  @Type(() => OfficialAlertLevelPreferenceDto)
  officialAlertLevels?: OfficialAlertLevelPreferenceDto[];

  @ApiPropertyOptional({
    type: [ThreatTypePreferenceDto],
    description:
      'Replaces every hazard type preference, one entry per type; absent keeps them.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique((item: ThreatTypePreferenceDto) => item.threatType)
  @ValidateNested({ each: true })
  @Type(() => ThreatTypePreferenceDto)
  threatTypes?: ThreatTypePreferenceDto[];

  @ApiPropertyOptional({
    type: [SignalKindPreferenceDto],
    description:
      'Replaces every signal kind preference, one entry per kind; absent keeps them.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique((item: SignalKindPreferenceDto) => item.signalKind)
  @ValidateNested({ each: true })
  @Type(() => SignalKindPreferenceDto)
  signalKinds?: SignalKindPreferenceDto[];
}

export class PreferencesDto {
  @ApiProperty(INSTALLATION_ID)
  installationId: string;

  @ApiProperty({
    type: [OfficialAlertLevelPreferenceDto],
    description: 'One entry per official alert level (RED, YELLOW).',
  })
  officialAlertLevels: OfficialAlertLevelPreferenceDto[];

  @ApiProperty({
    type: [ThreatTypePreferenceDto],
    description: 'One entry per hazard type of the catalogue.',
  })
  threatTypes: ThreatTypePreferenceDto[];

  @ApiProperty({
    type: [SignalKindPreferenceDto],
    description: 'One entry per informational signal kind.',
  })
  signalKinds: SignalKindPreferenceDto[];
}
