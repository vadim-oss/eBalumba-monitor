import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThreatTypeConfigDto } from './dto/threat-type-config.dto';
import { ThreatService } from './threat.service';

@ApiTags('catalog')
@Controller({ path: 'catalog', version: '1' })
export class CatalogController {
  constructor(private readonly threats: ThreatService) {}

  @Get('threat-types')
  @ApiOperation({
    summary: 'List the hazard type catalogue, most severe first.',
    description:
      'Seeded from `seeds/threat-types.json`. The client caches it and uses it to label, colour, speak and announce events.',
  })
  @ApiOkResponse({ type: [ThreatTypeConfigDto] })
  catalog(): Promise<ThreatTypeConfigDto[]> {
    return this.threats.listTypeConfigs();
  }
}
