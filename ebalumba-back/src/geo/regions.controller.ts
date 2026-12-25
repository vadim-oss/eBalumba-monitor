import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { API_EXAMPLE } from '../common/swagger/api-examples';
import {
  RegionCatalogDto,
  RegionCatalogQueryDto,
} from './dto/region-catalog.dto';
import { GeoService } from './geo.service';

@ApiTags('regions')
@Controller({ path: 'regions', version: '1' })
export class RegionsController {
  constructor(private readonly geo: GeoService) {}

  @Get()
  @ApiOperation({
    summary: 'List the regions of Arcadia, optionally of one level.',
    description:
      'The client loads `type=STATE&includeGeometry=true` once for the map and refreshes when `version` changes.',
  })
  @ApiOkResponse({ type: RegionCatalogDto })
  @ApiErrorResponses({ badRequest: 'Unknown region type.' })
  list(@Query() query: RegionCatalogQueryDto): Promise<RegionCatalogDto> {
    return this.geo.listCatalog({
      type: query.type,
      includeGeometry: query.includeGeometry,
    });
  }

  @Get(':stateId/children')
  @ApiOperation({
    summary: 'List the communities (or districts) of one state.',
    description:
      'Defaults to `type=COMMUNITY`; pass `includeGeometry=true` for the community outlines of the state map.',
  })
  @ApiParam({
    name: 'stateId',
    format: 'uuid',
    description: 'Id of a STATE region.',
    example: API_EXAMPLE.stateId,
  })
  @ApiOkResponse({ type: RegionCatalogDto })
  @ApiErrorResponses({
    badRequest: 'The state id is not a UUID, or the region type is unknown.',
    notFound: 'No state with that id.',
  })
  children(
    @Param('stateId', ParseUUIDPipe) stateId: string,
    @Query() query: RegionCatalogQueryDto,
  ): Promise<RegionCatalogDto> {
    return this.geo.listChildren({
      stateId,
      type: query.type,
      includeGeometry: query.includeGeometry,
    });
  }
}
