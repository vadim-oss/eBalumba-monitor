import { HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import type { DataSource } from 'typeorm';
import { SourceType } from '../common/enums';
import type { RedisService, RedisState } from '../cache/redis.service';
import type { RagSchema } from '../rag/rag-schema';
import type { SourceAdapterRegistry } from '../source/adapters/source-adapter.registry';
import type { SourceAdapterStatus } from '../source/interfaces/source-adapter.interface';
import { HealthController } from './health.controller';

function controller(params: {
  postgres: boolean;
  redis?: RedisState;
  extensions?: boolean;
  telegram?: SourceAdapterStatus;
}): HealthController {
  const dataSource = {
    query: jest.fn(async () => {
      if (!params.postgres) {
        throw new Error('connection refused');
      }
      return [{ '?column?': 1 }];
    }),
  } as unknown as DataSource;
  const redis = {
    healthCheck: jest.fn(async () => params.redis ?? 'up'),
  } as unknown as RedisService;
  const ragSchema = {
    healthCheck: jest.fn(async () => params.extensions ?? true),
  } as unknown as RagSchema;
  const adapters = {
    getAll: () => [
      {
        sourceType: SourceType.TELEGRAM,
        status: () => params.telegram ?? { state: 'disabled', detail: null },
      },
    ],
  } as unknown as SourceAdapterRegistry;
  return new HealthController(dataSource, redis, ragSchema, adapters);
}

function response(): { res: Response; status: jest.Mock } {
  const status = jest.fn();
  const res = { status } as unknown as Response;
  status.mockReturnValue(res);
  return { res, status };
}

describe('HealthController', () => {
  it('answers ok with 200 while PostgreSQL works, even without Redis', async () => {
    const { res, status } = response();
    const body = await controller({ postgres: true, redis: 'down' }).check(res);
    expect(body).toMatchObject({
      status: 'ok',
      postgres: true,
      pgvector: true,
      redis: 'down',
      sources: [{ sourceType: SourceType.TELEGRAM, state: 'disabled' }],
    });
    expect(status).not.toHaveBeenCalled();
  });

  it('answers down with 503 when PostgreSQL does not answer', async () => {
    const { res, status } = response();
    const body = await controller({ postgres: false }).check(res);
    expect(body).toMatchObject({
      status: 'down',
      postgres: false,
      pgvector: false,
    });
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });

  it('answers down with 503 when the required extensions are missing', async () => {
    const { res, status } = response();
    const body = await controller({ postgres: true, extensions: false }).check(
      res,
    );
    expect(body.status).toBe('down');
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
  });

  it('answers degraded with 200 when a source adapter gave up', async () => {
    const { res, status } = response();
    const body = await controller({
      postgres: true,
      telegram: { state: 'failed', detail: 'Telegram connection broken' },
    }).check(res);
    expect(body.status).toBe('degraded');
    expect(body.sources).toEqual([
      {
        sourceType: SourceType.TELEGRAM,
        state: 'failed',
        detail: 'Telegram connection broken',
      },
    ]);
    expect(status).not.toHaveBeenCalled();
  });
});
