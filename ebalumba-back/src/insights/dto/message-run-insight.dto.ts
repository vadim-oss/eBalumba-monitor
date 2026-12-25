import { ApiProperty } from '@nestjs/swagger';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  MovementDirection,
  ProcessingPath,
  ProcessingStatus,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnderstandingRunStatus,
} from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import {
  ACTION_PROPERTY,
  HAZARD_PROPERTY,
  KIND_PROPERTY,
  LOCATION_SOURCE_PROPERTY,
  ROLE_PROPERTY,
} from './insight-properties';
import { SignalInsightDto } from './signal-insight.dto';
import { AI_PROVIDER_PROFILES } from '../../ai/providers/provider-spec';

export class LocationMentionInsightDto {
  @ApiProperty({
    description: 'The place phrase as normalised from the text.',
    example: 'westhaven',
  })
  text: string;

  @ApiProperty({ ...ROLE_PROPERTY, example: LocationMentionRole.ORIGIN })
  role: LocationMentionRole;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Region the mention resolved to; null for an unresolved or tied mention.',
    example: 'WESTHAVEN',
  })
  regionCode: string | null;

  @ApiProperty({
    type: [String],
    description:
      'Every candidate region of the mention (several for a top-tier tie such as Millbrook).',
    example: ['WESTHAVEN'],
  })
  candidateRegionCodes: string[];
}

export class ClaimInsightDto {
  @ApiProperty(KIND_PROPERTY)
  kind: SignalKind;

  @ApiProperty(ACTION_PROPERTY)
  action: ThreatAction;

  @ApiProperty(HAZARD_PROPERTY)
  threatType: ThreatType | null;

  @ApiProperty(ROLE_PROPERTY)
  role: LocationMentionRole;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The place phrase the claim is about.',
    example: 'riverton',
  })
  mention: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Most specific region of the claim (community, else state, else country).',
    example: 'RIVERTON',
  })
  regionCode: string | null;

  @ApiProperty(LOCATION_SOURCE_PROPERTY)
  locationSource: ClaimLocationSource;

  @ApiProperty({
    enum: ClaimContextRelation,
    enumName: 'ClaimContextRelation',
    description:
      'How a reply relates to the message it answers: NONE, CONTINUATION (same hazard), REROUTE (new direction) or ADDITIONAL_THREAT.',
    example: ClaimContextRelation.NONE,
  })
  contextRelation: ClaimContextRelation;

  @ApiProperty({
    enum: MovementDirection,
    enumName: 'MovementDirection',
    nullable: true,
    description: 'Compass heading of the hazard; null when unknown.',
    example: MovementDirection.EAST,
  })
  movementDirection: MovementDirection | null;
}

export class ContractInsightDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Message structure contract the text was checked against.',
    example: 'WIRE_STATUS_V1',
  })
  code: string | null;

  @ApiProperty({
    description: 'The text has the structure of the contract.',
    example: true,
  })
  matched: boolean;

  @ApiProperty({
    description:
      'Every field parsed and validated, so the run was finalised by the contract.',
    example: true,
  })
  validated: boolean;
}

export class LlmInsightDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Provider that answered; null when no LLM call was made.',
    example: 'gemini',
  })
  provider: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Model that answered.',
    example: AI_PROVIDER_PROFILES.gemini.defaultModel,
  })
  model: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why the LLM was not called, when it was not.',
    example: 'ai_disabled',
  })
  skipReason: string | null;
}

export class RagInsightDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Local RAG gate decision of the live run; null when RAG was not consulted.',
    example: 'ACCEPTED_ACTIONABLE',
  })
  decision: string | null;

  @ApiProperty({
    type: [String],
    description: 'Gate rejection reasons, empty when accepted.',
    example: [],
  })
  reasons: string[];
}

export class RunInsightDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Understanding run id.',
    example: API_EXAMPLE.runId,
  })
  id: string;

  @ApiProperty({
    enum: UnderstandingRunStatus,
    enumName: 'UnderstandingRunStatus',
    description: 'How the run ended.',
    example: UnderstandingRunStatus.COMPLETED,
  })
  status: UnderstandingRunStatus;

  @ApiProperty({
    enum: ProcessingPath,
    enumName: 'ProcessingPath',
    description:
      'Which resolution produced the claims: DETERMINISTIC (rules, aliases, contracts), LOCAL_RAG, LLM or HYBRID.',
    example: ProcessingPath.DETERMINISTIC,
  })
  processingPath: ProcessingPath;

  @ApiProperty({
    enum: MessageDecision,
    enumName: 'MessageDecision',
    description:
      'ACTIONABLE (produces signals), NON_ACTIONABLE (understood, nothing to do) or UNRESOLVED.',
    example: MessageDecision.ACTIONABLE,
  })
  messageDecision: MessageDecision;

  @ApiProperty({
    enum: MessageClass,
    enumName: 'MessageClass',
    description: 'What kind of message it is.',
    example: MessageClass.THREAT,
  })
  messageClass: MessageClass;

  @ApiProperty({
    description: 'Why the claims were linked the way they were.',
    example: 'deterministic_claims',
  })
  claimsLinkReason: string;

  @ApiProperty({
    description: 'Why the run was (or was not) finalized without RAG and LLM.',
    example: 'trusted_structured_contract',
  })
  finalizationReason: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why the deterministic claim gate did not finalize free text.',
    example: 'AMBIGUOUS_LOCATION',
  })
  deterministicGateRejection: string | null;

  @ApiProperty({
    type: ContractInsightDto,
    description: 'Message structure contract outcome.',
  })
  contract: ContractInsightDto;

  @ApiProperty({ type: LlmInsightDto, description: 'LLM outcome.' })
  llm: LlmInsightDto;

  @ApiProperty({ type: RagInsightDto, description: 'Local RAG outcome.' })
  rag: RagInsightDto;

  @ApiProperty({
    type: [LocationMentionInsightDto],
    description: 'Place mentions found in the text, with their roles.',
  })
  locationMentions: LocationMentionInsightDto[];

  @ApiProperty({
    type: [ClaimInsightDto],
    description: 'The resolved claims, one per hazard and place.',
  })
  claims: ClaimInsightDto[];
}

export class MessageRunInsightDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Stored message id.',
    example: API_EXAMPLE.rawMessageId,
  })
  rawMessageId: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'External id of the source.',
    example: 'northfield-watch',
  })
  sourceExternalId: string | null;

  @ApiProperty({ description: 'Message id inside the source.', example: '1' })
  externalMessageId: string;

  @ApiProperty({
    description: 'Current text of the message.',
    example: 'Tornado spotted near Riverton',
  })
  text: string;

  @ApiProperty({
    enum: ProcessingStatus,
    enumName: 'ProcessingStatus',
    description: 'Processing status of the stored message.',
    example: ProcessingStatus.PROCESSED,
  })
  processingStatus: ProcessingStatus;

  @ApiProperty({
    description: 'The source edited the message after publishing it.',
    example: false,
  })
  edited: boolean;

  @ApiProperty({
    type: RunInsightDto,
    nullable: true,
    description: 'The current understanding run; null before the first run.',
  })
  run: RunInsightDto | null;

  @ApiProperty({
    type: [SignalInsightDto],
    description: 'Every signal the message produced, retracted ones included.',
  })
  signals: SignalInsightDto[];
}
