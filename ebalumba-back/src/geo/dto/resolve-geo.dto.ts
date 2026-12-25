import { ApiProperty } from '@nestjs/swagger';
import { IsNumber, Max, Min } from 'class-validator';
import { API_EXAMPLE } from '../../common/swagger/api-examples';

export class ResolveGeoDto {
  @ApiProperty({
    minimum: -90,
    maximum: 90,
    description: 'WGS 84 latitude in degrees.',
    example: 44.98738,
  })
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude: number;

  @ApiProperty({
    minimum: -180,
    maximum: 180,
    description: 'WGS 84 longitude in degrees.',
    example: -25.09042,
  })
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude: number;
}

export class ResolvedLocationDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'State containing the point (or the state of the community with the nearest centre when no polygon contains it); null only without any region geometry.',
    example: API_EXAMPLE.stateId,
  })
  stateId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Community containing the point, or the community with the nearest centre when no polygon contains it; null when only a state polygon contains the point.',
    example: API_EXAMPLE.communityId,
  })
  communityId: string | null;
}
