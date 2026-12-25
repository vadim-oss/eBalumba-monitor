import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Response } from 'express';
import { DataSource } from 'typeorm';
import { RedisService } from '../cache/redis.service';
import { RagSchema } from '../rag/rag-schema';
import { SourceAdapterRegistry } from '../source/adapters/source-adapter.registry';
import { HealthDto, type HealthStatus } from './dto/health.dto';

@ApiTags('health')
@Controller({ path: 'health', version: '1' })
export class HealthController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly ragSchema: RagSchema,
    private readonly adapters: SourceAdapterRegistry,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Report whether the service and its dependencies work.',
    description:
      '200 with `ok` or `degraded` while PostgreSQL answers with its extensions installed; 503 with `down` otherwise. Redis is reported (`disabled` while the LLM answer cache is off) but never changes the verdict (the service keeps working without its cache); a failed source adapter makes it `degraded`.',
  })
  @ApiOkResponse({ type: HealthDto })
  @ApiServiceUnavailableResponse({ type: HealthDto })
  async check(
    @Res({ passthrough: true }) response: Response,
  ): Promise<HealthDto> {
    const postgres = await this.postgresAnswers();
    const pgvector = postgres && (await this.ragSchema.healthCheck());
    const redis = await this.redis.healthCheck();
    const sources = this.adapters.getAll().map((adapter) => ({
      sourceType: adapter.sourceType,
      ...adapter.status(),
    }));

    const status = healthStatus(
      postgres && pgvector,
      sources.some((source) => source.state === 'failed'),
    );
    if (status === 'down') {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return {
      status,
      postgres,
      redis,
      pgvector,
      sources,
      timestamp: new Date().toISOString(),
    };
  }

  private async postgresAnswers(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}

function healthStatus(
  databaseReady: boolean,
  adapterFailed: boolean,
): HealthStatus {
  if (!databaseReady) {
    return 'down';
  }
  return adapterFailed ? 'degraded' : 'ok';
}
