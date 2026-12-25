import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateBy,
  ValidationOptions,
} from 'class-validator';
import {
  isWithinFutureSkew,
  MAX_FUTURE_SKEW_MS,
} from '../../common/max-future-skew';
import { ProcessingStatus } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';

const RAW_MESSAGE_ID = {
  format: 'uuid',
  description:
    'Id of the stored message; use it with the edit, reprocess and `GET /insights/runs/{rawMessageId}` endpoints.',
  example: API_EXAMPLE.rawMessageId,
} as const;

const PROCESSING_STATUS = {
  enum: ProcessingStatus,
  enumName: 'ProcessingStatus',
  description:
    'Where the message stands after this call: PROCESSED (pipeline finished), MISSING_REPLY_CONTEXT (waits for the message it replies to), FAILED (retried by the background worker), SKIPPED (deleted at the source).',
  example: ProcessingStatus.PROCESSED,
} as const;

/**
 * Rejects a timestamp more than {@link MAX_FUTURE_SKEW_MS} in the future: a
 * far-future publication time would give the event an evidence time that
 * never expires and that every later END would have to precede.
 */
function IsNotInFarFuture(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isNotInFarFuture',
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'string' ||
          Number.isNaN(Date.parse(value)) ||
          isWithinFutureSkew(new Date(value)),
        defaultMessage: () =>
          `$property is more than ${MAX_FUTURE_SKEW_MS / 60_000} minutes in the future`,
      },
    },
    options,
  );
}

export class DemoMessageDto {
  @ApiProperty({
    description: 'External id of a seeded source.',
    example: 'northfield-watch',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  sourceExternalId: string;

  @ApiProperty({
    description:
      'Message id inside the source; posting the same id again is treated as an edit.',
    example: '1',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  externalMessageId: string;

  @ApiProperty({
    maxLength: 4096,
    description: 'Message text as the source published it.',
    example: 'tornado spotted near Riverton heading toward Lakeshire Harbour',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  text: string;

  @ApiPropertyOptional({
    description:
      'Publication time (ISO 8601); defaults to the time of receipt. At most 5 minutes in the future (clock skew).',
    example: '2026-10-06T12:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  @IsNotInFarFuture()
  publishedAt?: string;

  @ApiPropertyOptional({
    description:
      'External id of the message in the same source this one replies to.',
    example: '1',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  replyToExternalMessageId?: string;
}

export class DemoMessageEditDto {
  @ApiProperty({
    description: 'New text of the message, as the source edited it.',
    example: 'Sorry, posted in the wrong group, please ignore',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  text: string;
}

export class DemoMessageResultDto {
  @ApiProperty(RAW_MESSAGE_ID)
  rawMessageId: string;

  @ApiProperty({
    description: 'External id of the source, as sent.',
    example: 'northfield-watch',
  })
  sourceExternalId: string;

  @ApiProperty({
    description: 'Message id inside the source, as stored.',
    example: '1',
  })
  externalMessageId: string;

  @ApiProperty(PROCESSING_STATUS)
  processingStatus: ProcessingStatus;
}

export class DemoReprocessResultDto {
  @ApiProperty(RAW_MESSAGE_ID)
  rawMessageId: string;

  @ApiProperty(PROCESSING_STATUS)
  processingStatus: ProcessingStatus;
}
