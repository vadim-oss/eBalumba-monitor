import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiProperty,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

/** The error body Nest writes for every 4xx answer of this API. */
export class ApiErrorDto {
  @ApiProperty({ description: 'HTTP status code.', example: 400 })
  statusCode: number;

  @ApiProperty({
    description:
      'What went wrong: one message, or one message per invalid field for a validation error.',
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: ['stateId must be a UUID'],
  })
  message: string | string[];

  @ApiProperty({ description: 'HTTP status text.', example: 'Bad Request' })
  error: string;
}

export interface ApiErrorDescriptions {
  badRequest?: string;
  unauthorized?: string;
  notFound?: string;
}

/** Documents the 4xx answers of an endpoint with the shared error body. */
export function ApiErrorResponses(
  errors: ApiErrorDescriptions,
): MethodDecorator & ClassDecorator {
  const decorators = [
    errors.badRequest &&
      ApiBadRequestResponse({
        type: ApiErrorDto,
        description: errors.badRequest,
      }),
    errors.unauthorized &&
      ApiUnauthorizedResponse({
        type: ApiErrorDto,
        description: errors.unauthorized,
      }),
    errors.notFound &&
      ApiNotFoundResponse({ type: ApiErrorDto, description: errors.notFound }),
  ].filter((decorator): decorator is MethodDecorator & ClassDecorator =>
    Boolean(decorator),
  );
  return applyDecorators(...decorators);
}
