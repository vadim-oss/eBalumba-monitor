import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { RegionType } from '../../common/enums';
import { API_EXAMPLE } from '../../common/swagger/api-examples';
import { Region } from '../entities/region.entity';
import { GeoJsonGeometryDto, GeoJsonPointDto } from './geojson.dto';

export class RegionCatalogQueryDto {
  @ApiPropertyOptional({
    enum: RegionType,
    enumName: 'RegionType',
    description:
      'Only regions of this level. `GET /regions/{stateId}/children` defaults to COMMUNITY.',
    example: RegionType.STATE,
  })
  @IsOptional()
  @IsEnum(RegionType)
  type?: RegionType;

  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      'Include the GeoJSON outline of every region (large; the client caches it by `version`).',
    example: true,
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  includeGeometry?: boolean;
}

export class RegionDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Region id; every other endpoint addresses regions by it.',
    example: API_EXAMPLE.stateId,
  })
  id: string;

  @ApiProperty({ description: 'Display name.', example: 'Lakeshire' })
  name: string;

  @ApiProperty({
    enum: RegionType,
    enumName: 'RegionType',
    description: 'Administrative level.',
    example: RegionType.STATE,
  })
  type: RegionType;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Administrative parent: the country for a state, the state for a district or community.',
    example: API_EXAMPLE.countryId,
  })
  parentId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Seed code of the region.',
    example: 'LAKESHIRE',
  })
  code: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Code that official alerts use to address this region. Never reuse it as `id`.',
    example: 'LAKESHIRE',
  })
  officialRegionCode: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The state whose hazards this one also shows on the map (Arcadia City shows Lakeshire).',
    example: null,
  })
  threatCoverageParentId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name of the community centre settlement (COMMUNITY only); clients show a community as "centre (community)" when the two differ.',
    example: null,
  })
  centerName: string | null;

  @ApiProperty({
    type: GeoJsonPointDto,
    nullable: true,
    description: 'Centre point used for markers and nearest-region lookups.',
  })
  center: GeoJsonPointDto | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Last change of the region row.',
    example: API_EXAMPLE.timestamp,
  })
  updatedAt: string;

  @ApiPropertyOptional({
    type: GeoJsonGeometryDto,
    nullable: true,
    description: 'Outline; present only with `includeGeometry=true`.',
  })
  geometry?: GeoJsonGeometryDto | null;
}

export class RegionCatalogDto {
  @ApiProperty({
    description:
      'Cache key: latest region change plus the item shape version; refetch with geometry when it differs from the cached copy.',
    example: `${API_EXAMPLE.timestamp};v5`,
  })
  version: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Latest `updatedAt` among the items.',
    example: API_EXAMPLE.timestamp,
  })
  updatedAt: string;

  @ApiProperty({
    type: [RegionDto],
    description: 'Regions ordered by name.',
  })
  items: RegionDto[];
}

export function toPublicRegion(
  region: Region,
  includeGeometry: boolean,
): RegionDto {
  const dto: RegionDto = {
    id: region.id,
    name: region.name,
    type: region.type,
    parentId: region.parentId,
    code: region.code,
    officialRegionCode: region.officialRegionCode,
    threatCoverageParentId: region.threatCoverageParentId ?? null,
    centerName:
      region.type === RegionType.COMMUNITY ? (region.centerName ?? null) : null,
    center: region.center,
    updatedAt: region.updatedAt.toISOString(),
  };
  if (includeGeometry) {
    dto.geometry = region.geometry;
  }
  return dto;
}

/**
 * Bumped when the catalog item shape changes, so clients that compare
 * `version` with their cached copy fetch the new fields.
 */
const CATALOG_SHAPE_VERSION = 'v5';

export function toRegionCatalogResponse(
  regions: Region[],
  includeGeometry: boolean,
): RegionCatalogDto {
  const latest = regions.reduce<Date | null>((max, region) => {
    if (!max || region.updatedAt > max) {
      return region.updatedAt;
    }
    return max;
  }, null);
  const updatedAt = (latest ?? new Date(0)).toISOString();
  return {
    version: `${updatedAt};${CATALOG_SHAPE_VERSION}`,
    updatedAt,
    items: regions.map((region) => toPublicRegion(region, includeGeometry)),
  };
}
