import { Controller, Get, Query, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { IsInt, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { Server } from 'http';
import {
  configureHttpApplication,
  HTTP_HEADERS_TIMEOUT_MS,
  HTTP_KEEP_ALIVE_TIMEOUT_MS,
} from './configure-http-application';

class EchoQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limit?: number;
}

@Controller({ path: 'echo', version: '1' })
class EchoController {
  @Get()
  echo(@Query() query: EchoQuery): EchoQuery {
    return query;
  }
}

describe('configureHttpApplication', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureHttpApplication(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves routes under /api/v1, transforms DTOs and drops unknown fields', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/echo?limit=5&extra=1')
      .expect(200);

    expect(response.body).toEqual({ limit: 5 });
  });

  it('rejects an invalid DTO with 400', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/echo?limit=many')
      .expect(400);
  });

  it('does not serve unversioned paths', async () => {
    await request(app.getHttpServer()).get('/echo').expect(404);
  });

  it('keeps idle connections longer than clients do', () => {
    const server = app.getHttpServer() as unknown as Server;

    expect(server.keepAliveTimeout).toBe(HTTP_KEEP_ALIVE_TIMEOUT_MS);
    expect(HTTP_KEEP_ALIVE_TIMEOUT_MS).toBeGreaterThan(15_000);
    expect(server.headersTimeout).toBe(HTTP_HEADERS_TIMEOUT_MS);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });
});

describe('configureHttpApplication CORS', () => {
  async function appWith(
    corsOrigins?: readonly string[],
  ): Promise<INestApplication<App>> {
    const moduleRef = await Test.createTestingModule({
      controllers: [EchoController],
    }).compile();
    const app = moduleRef.createNestApplication<INestApplication<App>>({
      logger: false,
    });
    configureHttpApplication(app, { corsOrigins });
    await app.init();
    return app;
  }

  it('sends no CORS headers when no origin is configured', async () => {
    const app = await appWith(undefined);
    try {
      const response = await request(app.getHttpServer())
        .get('/api/v1/echo')
        .set('Origin', 'https://elsewhere.example')
        .expect(200);
      expect(response.headers).not.toHaveProperty(
        'access-control-allow-origin',
      );
    } finally {
      await app.close();
    }
  });

  it('allows only the configured origins', async () => {
    const app = await appWith(['https://allowed.example']);
    try {
      const allowed = await request(app.getHttpServer())
        .get('/api/v1/echo')
        .set('Origin', 'https://allowed.example')
        .expect(200);
      expect(allowed.headers['access-control-allow-origin']).toBe(
        'https://allowed.example',
      );
      const other = await request(app.getHttpServer())
        .get('/api/v1/echo')
        .set('Origin', 'https://elsewhere.example')
        .expect(200);
      expect(other.headers).not.toHaveProperty('access-control-allow-origin');
    } finally {
      await app.close();
    }
  });

  it('allows every origin for `*`', async () => {
    const app = await appWith(['*']);
    try {
      const response = await request(app.getHttpServer())
        .get('/api/v1/echo')
        .set('Origin', 'https://any.example')
        .expect(200);
      expect(response.headers['access-control-allow-origin']).toBe('*');
    } finally {
      await app.close();
    }
  });
});
