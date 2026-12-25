import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RegionType } from '../common/enums';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import { GeoService } from '../geo/geo.service';
import {
  CurrentThreatsQueryDto,
  INVALID_REGION_SCOPE,
  RegionScopeQueryDto,
  regionIdsFromQuery,
} from './dto/region-scope-query.dto';
import { ThreatEventDto } from './dto/threat-event.dto';
import { ThreatEvent } from './entities/threat-event.entity';
import { CURRENT_LIMIT, HISTORY_LIMIT, ThreatService } from './threat.service';

@ApiTags('threats')
@Controller({ path: 'threats', version: '1' })
export class ThreatController {
  constructor(
    private readonly threats: ThreatService,
    private readonly geo: GeoService,
  ) {}

  @Get('current')
  @ApiOperation({
    summary: 'List the active hazard events of a community, state or country.',
    description: `At most ${CURRENT_LIMIT} events of the selected regions, newest evidence first; with \`includeCoverageGroup\` the current events of the coverage group follow, at most ${CURRENT_LIMIT} more. Clients load this on start and after reconnecting, then follow \`threat.updated\` on the stream.`,
  })
  @ApiOkResponse({ type: [ThreatEventDto] })
  @ApiErrorResponses({ badRequest: INVALID_REGION_SCOPE })
  async current(
    @Query() query: CurrentThreatsQueryDto,
  ): Promise<ThreatEventDto[]> {
    const regionIds = regionIdsFromQuery(query);
    const events = await this.threats.findCurrent(regionIds);
    const groupEvents = query.includeCoverageGroup
      ? await this.coverageGroupEvents(regionIds, events)
      : [];
    const all = [...events, ...groupEvents];
    const regions = await this.geo.findManyByIds(threatRegionIds(all));
    return this.threats.toPublicAll(all, regions);
  }

  @Get('history')
  @ApiOperation({
    summary:
      'List the most recent hazard events of a region, ended ones included.',
    description: `At most ${HISTORY_LIMIT} events, newest evidence first.`,
  })
  @ApiOkResponse({ type: [ThreatEventDto] })
  @ApiErrorResponses({ badRequest: INVALID_REGION_SCOPE })
  async history(
    @Query() query: RegionScopeQueryDto,
  ): Promise<ThreatEventDto[]> {
    const regionIds = regionIdsFromQuery(query);
    const events = await this.threats.findHistory(regionIds);
    const regions = await this.geo.findManyByIds(threatRegionIds(events));
    return this.threats.toPublicAll(events, regions);
  }

  /**
   * Current events of the other states of the selected state's coverage
   * group (its coverage parent and the states covered by it), not already
   * in `events`.
   */
  private async coverageGroupEvents(
    regionIds: string[],
    events: ThreatEvent[],
  ): Promise<ThreatEvent[]> {
    const selected = await this.geo.findManyByIds(regionIds);
    const stateIds = new Set(
      selected.flatMap((region) =>
        region.type === RegionType.STATE
          ? [region.id]
          : region.type === RegionType.COMMUNITY && region.parentId
            ? [region.parentId]
            : [],
      ),
    );
    const parentIds = selected
      .filter((region) => stateIds.has(region.id))
      .map((region) => region.threatCoverageParentId)
      .filter((id): id is string => Boolean(id));
    const children = await this.geo.findCoveredStates([
      ...stateIds,
      ...parentIds,
    ]);
    const groupIds = [
      ...new Set([...parentIds, ...children.map((region) => region.id)]),
    ].filter((id) => !stateIds.has(id));
    if (groupIds.length === 0) {
      return [];
    }
    const known = new Set(events.map((event) => event.id));
    return (await this.threats.findCurrent(groupIds)).filter(
      (event) => !known.has(event.id),
    );
  }
}

function threatRegionIds(events: ThreatEvent[]): string[] {
  return events.flatMap((event) =>
    [
      event.countryId,
      event.stateId,
      event.communityId,
      event.districtId,
    ].filter((value): value is string => Boolean(value)),
  );
}
