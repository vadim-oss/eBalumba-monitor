import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  MessageClass,
  ThreatType,
  UnknownSemanticRole,
} from '../../common/enums';

export const UNKNOWN_TERM_SORTS = ['occurrenceCount', 'lastSeenAt'] as const;
export type UnknownTermSort = (typeof UNKNOWN_TERM_SORTS)[number];

export class UnknownTermsQueryDto {
  @ApiPropertyOptional({
    enum: UnknownSemanticRole,
    enumName: 'UnknownSemanticRole',
    description: 'Only terms the LLM took for this kind of word.',
    example: UnknownSemanticRole.THREAT_TERM,
  })
  @IsOptional()
  @IsEnum(UnknownSemanticRole)
  semanticRole?: UnknownSemanticRole;

  @ApiPropertyOptional({
    enum: MessageClass,
    enumName: 'MessageClass',
    description: 'Only terms observed in messages of this class.',
    example: MessageClass.THREAT,
  })
  @IsOptional()
  @IsEnum(MessageClass)
  messageClass?: MessageClass;

  @ApiPropertyOptional({
    enum: ThreatType,
    enumName: 'ThreatType',
    description: 'Only terms whose observations predicted this hazard type.',
    example: ThreatType.STORM_HAIL,
  })
  @IsOptional()
  @IsEnum(ThreatType)
  predictedThreatType?: ThreatType;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Only terms seen in at least this many messages.',
    example: 2,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  minOccurrences?: number;

  @ApiPropertyOptional({
    minimum: 1,
    description: 'Only terms used by at least this many different sources.',
    example: 2,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  minDistinctSources?: number;

  @ApiPropertyOptional({
    enum: UNKNOWN_TERM_SORTS,
    enumName: 'UnknownTermSort',
    default: 'occurrenceCount',
    example: 'lastSeenAt',
    description: 'Descending order; at most 200 rows are returned.',
  })
  @IsOptional()
  @IsIn(UNKNOWN_TERM_SORTS)
  sort?: UnknownTermSort;
}
