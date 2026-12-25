import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OfficialAlertsCurrentDto } from './dto/official-alert.dto';
import { OfficialAlertTreeDto } from './dto/official-alert-tree.dto';
import { OfficialAlertService } from './official-alert.service';

export const OFFICIAL_ALERTS_API_TAG = 'official-alerts';

@ApiTags(OFFICIAL_ALERTS_API_TAG)
@Controller({ path: 'official-alerts', version: '1' })
export class OfficialAlertController {
  constructor(private readonly officialAlerts: OfficialAlertService) {}

  @Get('current')
  @ApiOperation({
    summary: 'List the official alert fills of the map layer.',
    description:
      'Official alerts are a separate layer from hazard events: each entry paints whole regions (`coverage`), and the client follows changes through `official-alert.updated` on the stream.',
  })
  @ApiOkResponse({ type: OfficialAlertsCurrentDto })
  async current(): Promise<OfficialAlertsCurrentDto> {
    return {
      alerts: await this.officialAlerts.getCurrentPublic(),
      catalog: this.officialAlerts.catalog(),
    };
  }

  @Get('tree')
  @ApiOperation({
    summary: 'List the current official alerts nested by region hierarchy.',
    description:
      'Shows which regions each alert paints by region name, nested state > district > community; meant for inspecting coverage, the map uses `GET /official-alerts/current`.',
  })
  @ApiOkResponse({ type: OfficialAlertTreeDto })
  async tree(): Promise<OfficialAlertTreeDto> {
    return {
      alerts: await this.officialAlerts.getCurrentTree(),
      catalog: this.officialAlerts.catalog(),
    };
  }
}
