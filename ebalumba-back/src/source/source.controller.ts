import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SourceDto, toSourceDto } from './dto/source.dto';
import { SourceService } from './source.service';

@ApiTags('sources')
@Controller({ path: 'sources', version: '1' })
export class SourceController {
  constructor(private readonly sources: SourceService) {}

  @Get()
  @ApiOperation({
    summary: 'List the enabled message sources.',
    description:
      'Sources are seeded from `seeds/sources.json`; disabled sources are left out.',
  })
  @ApiOkResponse({ type: [SourceDto] })
  async list(): Promise<SourceDto[]> {
    return (await this.sources.findEnabled()).map(toSourceDto);
  }
}
