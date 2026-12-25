import { ApiProperty } from '@nestjs/swagger';
import {
  ClaimLocationSource,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatStatus,
  ThreatType,
} from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import {
  ACTION_PROPERTY,
  HAZARD_PROPERTY,
  KIND_PROPERTY,
  LOCATION_SOURCE_PROPERTY,
} from './insight-properties';

export class SignalEventInsightDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Hazard event id.',
    example: API_EXAMPLE.threatEventId,
  })
  id: string;

  @ApiProperty({
    enum: ThreatStatus,
    enumName: 'ThreatStatus',
    description: 'Current status of the event.',
    example: ThreatStatus.ACTIVE,
  })
  status: ThreatStatus;

  @ApiProperty({ description: 'Current event version.', example: 3 })
  version: number;

  @ApiProperty({ description: 'Current event confidence.', example: 0.988 })
  confidence: number;
}

export class SignalInsightDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Signal id.',
    example: API_EXAMPLE.signalId,
  })
  id: string;

  @ApiProperty(KIND_PROPERTY)
  kind: SignalKind;

  @ApiProperty(ACTION_PROPERTY)
  action: ThreatAction;

  @ApiProperty(HAZARD_PROPERTY)
  threatType: ThreatType | null;

  @ApiProperty({
    enum: ResolutionMethod,
    enumName: 'ResolutionMethod',
    description:
      'Which path decided the claim: RULE (a message structure contract of a trusted source), DETERMINISTIC (the deterministic claim gate), ALIAS (a learned alias lookup), LOCAL_RAG (verified past decisions), LLM (the structured LLM call) or AGENT (the tool-calling ambiguity agent).',
    example: ResolutionMethod.DETERMINISTIC,
  })
  resolutionMethod: ResolutionMethod;

  @ApiProperty({
    description:
      'Signal confidence: source trust weight x min(location confidence, hazard confidence, relation confidence).',
    example: 0.528,
  })
  totalConfidence: number;

  @ApiProperty({ ...LOCATION_SOURCE_PROPERTY, nullable: true })
  locationSource: ClaimLocationSource | null;

  @ApiProperty({
    type: [String],
    description: 'Codes of the regions the signal is placed in.',
    example: ['RIVERTON'],
  })
  regionCodes: string[];

  @ApiProperty({
    description: 'The signal was withdrawn because its message changed.',
    example: false,
  })
  retracted: boolean;

  @ApiProperty({
    enum: SignalRetractionReason,
    enumName: 'SignalRetractionReason',
    nullable: true,
    description: 'Why the signal was withdrawn; null while it stands.',
    example: null,
  })
  retractionReason: SignalRetractionReason | null;

  @ApiProperty({
    type: [SignalEventInsightDto],
    description: 'Hazard events this signal is evidence of.',
  })
  threatEvents: SignalEventInsightDto[];
}
