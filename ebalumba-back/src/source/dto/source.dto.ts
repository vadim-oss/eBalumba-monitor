import { ApiProperty } from '@nestjs/swagger';
import { SourceType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import type { Source } from '../entities/source.entity';

export class SourceDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Source id.',
    example: API_EXAMPLE.sourceId,
  })
  id: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Stable id of the source in its own system; demo ingestion addresses sources by it.',
    example: 'lakeshire-spotters',
  })
  externalId: string | null;

  @ApiProperty({ description: 'Display name.', example: 'Lakeshire Spotters' })
  name: string;

  @ApiProperty({
    enum: SourceType,
    enumName: 'SourceType',
    description: 'How the source delivers messages.',
    example: SourceType.HTTP_API,
  })
  type: SourceType;

  @ApiProperty({
    description:
      'Only official sources can have messages finalised by a message structure contract (no RAG, no LLM).',
    example: false,
  })
  isOfficial: boolean;

  @ApiProperty({
    description:
      'Weight in 0..1 that scales the confidence of every signal from this source.',
    example: 0.55,
  })
  trustWeight: number;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Region assumed when a message names no place (a hazard reported "here").',
    example: API_EXAMPLE.stateId,
  })
  defaultRegionId: string | null;

  @ApiProperty({
    type: [String],
    description:
      'Signatures the source appends to its posts; an edit that only changes one is not reprocessed.',
    example: ['Follow Lakeshire Spotters for live updates'],
  })
  signatures: string[];
}

export function toSourceDto(source: Source): SourceDto {
  return {
    id: source.id,
    externalId: source.externalId,
    name: source.name,
    type: source.type,
    isOfficial: source.isOfficial,
    trustWeight: source.trustWeight,
    defaultRegionId: source.defaultRegionId,
    signatures: source.signatures,
  };
}
