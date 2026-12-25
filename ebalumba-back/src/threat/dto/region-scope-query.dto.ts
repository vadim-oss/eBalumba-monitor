import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { API_EXAMPLE } from '../../common/swagger/api-examples';

/**
 * Selects the regions whose events a list shows. Several ids combine with
 * OR; without any id the list covers the whole country.
 */
export class RegionScopeQueryDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'A COMMUNITY region: its own events plus country-wide ones.',
    example: API_EXAMPLE.communityId,
  })
  @IsOptional()
  @IsUUID()
  communityId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'A STATE region: its state-wide and community events plus country-wide ones.',
    example: API_EXAMPLE.stateId,
  })
  @IsOptional()
  @IsUUID()
  stateId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'The COUNTRY region: every event of the country.',
    example: API_EXAMPLE.countryId,
  })
  @IsOptional()
  @IsUUID()
  countryId?: string;
}

/** The region ids of a scope query; empty means the whole country. */
export function regionIdsFromQuery(query: RegionScopeQueryDto): string[] {
  return [query.communityId, query.stateId, query.countryId].filter(
    (value): value is string => Boolean(value),
  );
}

export const INVALID_REGION_SCOPE = 'A region id is not a UUID.';

export class CurrentThreatsQueryDto extends RegionScopeQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      "Also return the current events of the selected state's coverage group (a city-state and its coverage parent: Arcadia City and Lakeshire), community events included, as if the city were one of the parent state's communities.",
    example: false,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeCoverageGroup?: boolean;
}
