import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { ResolveGeoDto, ResolvedLocationDto } from './dto/resolve-geo.dto';
import { GeoService } from './geo.service';

@ApiTags('geo')
@Controller({ path: 'geo', version: '1' })
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  @Post('resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Find the state and community that contain a point.',
    description:
      'Uses the PostGIS region outlines; a point outside every outline but within 25 km of one (offshore, on a border gap) resolves to the community with the nearest centre (and its state) instead.',
  })
  @ApiOkResponse({ type: ResolvedLocationDto })
  @ApiErrorResponses({
    badRequest: 'Latitude or longitude missing or out of range.',
    notFound: 'The point is more than 25 km from every region outline.',
  })
  resolve(@Body() body: ResolveGeoDto): Promise<ResolvedLocationDto> {
    return this.geo.resolvePoint(body.latitude, body.longitude);
  }
}
