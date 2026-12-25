import { MODULE_METADATA } from '@nestjs/common/constants';
import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { AppModule } from '../../app.module';
import { DemoIngestionController } from '../../ingestion/demo-ingestion.controller';
import { IngestionModule } from '../../ingestion/ingestion.module';
import { InsightsController } from '../../insights/insights.controller';
import { InsightsModule } from '../../insights/insights.module';
import { SWAGGER_TAG_DESCRIPTIONS } from './swagger.config';
import { buildApiDocument } from './testing/api-document.fixture';

describe('Swagger document', () => {
  let app: INestApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    ({ app, document } = await buildApiDocument());
  });

  afterAll(async () => {
    await app.close();
  });

  it('documents the demo and insights tags with their descriptions', () => {
    const tags = document.tags ?? [];
    expect(tags).toEqual(
      expect.arrayContaining([
        { name: 'demo', description: SWAGGER_TAG_DESCRIPTIONS.demo },
        { name: 'insights', description: SWAGGER_TAG_DESCRIPTIONS.insights },
      ]),
    );
    expect(SWAGGER_TAG_DESCRIPTIONS.demo).toContain(
      'The routes are anonymous.',
    );
  });

  it('says that the client groups are anonymous and device-scoped', () => {
    const tags = document.tags ?? [];
    for (const tag of ['installations', 'location', 'preferences']) {
      expect(tags).toContainEqual({
        name: tag,
        description: SWAGGER_TAG_DESCRIPTIONS[tag],
      });
      expect(SWAGGER_TAG_DESCRIPTIONS[tag]).toContain('no credentials');
      expect(SWAGGER_TAG_DESCRIPTIONS[tag]).toContain(
        'the installation id is the only client identity',
      );
    }
  });

  it('lists the demo ingestion endpoints under the demo tag', () => {
    expect(document.paths['/api/v1/demo/messages']?.post?.tags).toEqual([
      'demo',
    ]);
    expect(
      document.paths['/api/v1/demo/messages/{rawMessageId}/reprocess']?.post
        ?.tags,
    ).toEqual(['demo']);
    expect(
      document.paths['/api/v1/demo/messages/{rawMessageId}']?.patch?.tags,
    ).toEqual(['demo']);
  });

  it('lists the read-only insights endpoints under the insights tag', () => {
    for (const path of [
      '/api/v1/insights/unknown-terms',
      '/api/v1/insights/rag/shadow-metrics',
      '/api/v1/insights/pipeline',
      '/api/v1/insights/runs/{rawMessageId}',
      '/api/v1/insights/runtime',
    ]) {
      const item = document.paths[path];
      expect(item?.get?.tags).toEqual(['insights']);
      expect(item?.post).toBeUndefined();
    }
  });

  it('documents the pipeline query parameters and an example answer', () => {
    const get = document.paths['/api/v1/insights/pipeline']?.get;
    expect(
      (get?.parameters ?? []).map((item) => 'name' in item && item.name),
    ).toEqual(expect.arrayContaining(['period', 'from', 'to']));
    const ok = get?.responses['200'];
    expect(
      ok && 'content' in ok
        ? ok.content?.['application/json']?.example
        : undefined,
    ).toMatchObject({
      period: 'hour',
      timeZone: 'UTC',
    });
  });

  it('documents the SSE stream, its event names and payload schemas', () => {
    const get = document.paths['/api/v1/stream']?.get;
    const ok = get?.responses['200'];
    expect(ok && 'content' in ok ? Object.keys(ok.content ?? {}) : []).toEqual([
      'text/event-stream',
    ]);
    for (const event of [
      'threat.updated',
      'info.updated',
      'official-alert.updated',
      'heartbeat',
    ]) {
      expect(get?.description).toContain(`\`${event}\``);
    }
    for (const schema of [
      'ThreatUpdatedEventDto',
      'InfoUpdatedEventDto',
      'OfficialAlertUpdatedEventDto',
    ]) {
      expect(get?.description).toContain(schema);
      expect(document.components?.schemas?.[schema]).toBeDefined();
    }
  });

  it('documents the webhook signature headers and the signing recipe', () => {
    const post = document.paths['/api/v1/official-alerts/webhook']?.post;
    const headers = (post?.parameters ?? []).flatMap((parameter) =>
      'in' in parameter && parameter.in === 'header'
        ? [{ name: parameter.name, required: parameter.required }]
        : [],
    );
    expect(headers).toEqual([
      { name: 'x-signature', required: true },
      { name: 'x-timestamp', required: true },
    ]);
    expect(post?.description).toContain('HMAC-SHA256');
    expect(post?.description).toContain('`${timestamp}.${rawBody}`');
    expect(post?.description).toContain('five minutes');
    expect(Object.keys(post?.responses ?? {}).sort()).toEqual([
      '200',
      '400',
      '401',
      '404',
    ]);
  });

  it('registers the demo ingestion and insights controllers in modules AppModule imports', () => {
    const controllersOf = (module: object): unknown[] =>
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module) as unknown[];
    const importsOf = (module: object): unknown[] =>
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, module) as unknown[];

    expect(controllersOf(IngestionModule)).toContain(DemoIngestionController);
    expect(controllersOf(InsightsModule)).toContain(InsightsController);
    expect(importsOf(AppModule)).toEqual(
      expect.arrayContaining([IngestionModule, InsightsModule]),
    );
  });
});
