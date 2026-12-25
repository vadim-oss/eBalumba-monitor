import { Body, Controller, Post, Put } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/swagger/api-error.dto';
import {
  CreateInstallationDto,
  InstallationDto,
  LocationUpdateDto,
  toInstallationDto,
} from './dto/installation.dto';
import { InstallationService } from './installation.service';

@ApiTags('installations')
@Controller({ path: 'installations', version: '1' })
export class InstallationController {
  constructor(private readonly installations: InstallationService) {}

  @Post()
  @ApiOperation({
    summary: 'Register a client installation with default preferences.',
    description:
      'Called once on first start. Every hazard type, official alert level and signal kind gets its default notification preference. The returned id is the only client identity: it is sent with every location and preference call, and anyone holding it can update that installation.',
  })
  @ApiCreatedResponse({ type: InstallationDto })
  @ApiErrorResponses({
    badRequest:
      'Unknown platform or location mode, an id that is not a UUID, or a community or state id that names no such region.',
  })
  async create(@Body() body: CreateInstallationDto): Promise<InstallationDto> {
    return toInstallationDto(await this.installations.create(body));
  }
}

@ApiTags('location')
@Controller({ path: 'location', version: '1' })
export class LocationController {
  constructor(private readonly installations: InstallationService) {}

  @Put()
  @ApiOperation({
    summary: 'Update the home or current community of an installation.',
    description:
      'Only the fields present in the body change; `lastSeenAt` is set to now. The installation id in the body is the only proof of identity: anyone holding it can update that installation.',
  })
  @ApiOkResponse({ type: InstallationDto })
  @ApiErrorResponses({
    badRequest:
      'Missing installation id, an id that is not a UUID, an unknown location mode, or a community or state id that names no such region.',
    notFound: 'No installation with that id.',
  })
  async update(@Body() body: LocationUpdateDto): Promise<InstallationDto> {
    return toInstallationDto(
      await this.installations.updateLocation(body.installationId, body),
    );
  }
}
