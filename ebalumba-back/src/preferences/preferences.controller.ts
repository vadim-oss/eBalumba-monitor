import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import {
  PreferencesDto,
  PreferencesQueryDto,
  UpdatePreferencesDto,
} from './dto/preferences.dto';
import { PreferencesService } from './preferences.service';

@ApiTags('preferences')
@Controller({ path: 'preferences', version: '1' })
export class PreferencesController {
  constructor(private readonly preferences: PreferencesService) {}

  @Get()
  @ApiOperation({
    summary: 'Get the notification preferences of an installation.',
    description:
      'Every hazard type, official alert level and signal kind is listed; entries the installation never stored come back with their defaults.',
  })
  @ApiOkResponse({ type: PreferencesDto })
  @ApiErrorResponses({
    badRequest: 'The installation id is not a UUID.',
    notFound: 'No installation with that id.',
  })
  list(@Query() query: PreferencesQueryDto): Promise<PreferencesDto> {
    return this.preferences.get(query.installationId);
  }

  @Put()
  @ApiOperation({
    summary: 'Replace the notification preferences of an installation.',
    description:
      'Each list that is present replaces all stored entries of its group in one transaction; an absent list keeps its group unchanged. A list naming the same type, level or kind twice is rejected.',
  })
  @ApiOkResponse({ type: PreferencesDto })
  @ApiErrorResponses({
    badRequest:
      'Missing installation id, an id that is not a UUID, an entry with an unknown type, level or kind, or a type, level or kind listed twice.',
    notFound: 'No installation with that id.',
  })
  update(@Body() body: UpdatePreferencesDto): Promise<PreferencesDto> {
    return this.preferences.replace(body.installationId, {
      officialAlertLevels: body.officialAlertLevels,
      threatTypes: body.threatTypes,
      signalKinds: body.signalKinds,
    });
  }
}
