import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { GeoService } from '../geo/geo.service';
import { InfoEventDto } from './dto/info-event.dto';
import {
  INVALID_REGION_SCOPE,
  RegionScopeQueryDto,
  regionIdsFromQuery,
} from './dto/region-scope-query.dto';
import { InfoEvent } from './entities/info-event.entity';
import { InfoService } from './info.service';
import { CURRENT_LIMIT, HISTORY_LIMIT } from './threat.service';

@ApiTags('info')
@Controller({ path: 'info', version: '1' })
export class InfoController {
  constructor(
    private readonly info: InfoService,
    private readonly geo: GeoService,
  ) {}

  @Get('current')
  @ApiOperation({
    summary: 'List the advisories on display for a state or the country.',
    description: `At most ${CURRENT_LIMIT} advisories, newest evidence first. Advisories are placed on a state or the whole country, so a community id matches only country-wide ones; pass its state id to see the state advisories too.`,
  })
  @ApiOkResponse({ type: [InfoEventDto] })
  @ApiErrorResponses({ badRequest: INVALID_REGION_SCOPE })
  async current(@Query() query: RegionScopeQueryDto): Promise<InfoEventDto[]> {
    const regionIds = regionIdsFromQuery(query);
    const events = await this.info.findCurrent(regionIds);
    const regions = await this.geo.findManyByIds(infoRegionIds(events));
    return this.info.toPublicAll(events, regions);
  }

  @Get('history')
  @ApiOperation({
    summary:
      'List the most recent advisories of a region, expired ones included.',
    description: `At most ${HISTORY_LIMIT} advisories, newest evidence first.`,
  })
  @ApiOkResponse({ type: [InfoEventDto] })
  @ApiErrorResponses({ badRequest: INVALID_REGION_SCOPE })
  async history(@Query() query: RegionScopeQueryDto): Promise<InfoEventDto[]> {
    const regionIds = regionIdsFromQuery(query);
    const events = await this.info.findHistory(regionIds);
    const regions = await this.geo.findManyByIds(infoRegionIds(events));
    return this.info.toPublicAll(events, regions);
  }
}

function infoRegionIds(events: InfoEvent[]): string[] {
  return events.flatMap((event) =>
    [event.countryId, event.stateId].filter((value): value is string =>
      Boolean(value),
    ),
  );
}
