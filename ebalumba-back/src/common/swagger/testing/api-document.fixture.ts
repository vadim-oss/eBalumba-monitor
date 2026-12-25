import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import type { DynamicModule, INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { OpenAPIObject } from '@nestjs/swagger';
import { AppModule } from '../../../app.module';
import { configureHttpApplication } from '../../http/configure-http-application';
import { createSwaggerDocument } from '../swagger.config';

type ModuleEntry = Type<unknown> | DynamicModule;

function isModuleEntry(item: unknown): item is ModuleEntry {
  return (
    typeof item === 'function' ||
    (typeof item === 'object' && item !== null && 'module' in item)
  );
}

/** Every controller registered in a module reachable from `root`. */
export function controllersOf(root: ModuleEntry): Type<unknown>[] {
  const seen = new Set<Type<unknown>>();
  const controllers = new Set<Type<unknown>>();
  const visit = (entry: ModuleEntry): void => {
    const type = 'module' in entry ? entry.module : entry;
    if (seen.has(type)) {
      return;
    }
    seen.add(type);
    const meta = (key: string): unknown[] =>
      (Reflect.getMetadata(key, type) as unknown[] | undefined) ?? [];
    const dynamic = 'module' in entry ? entry : undefined;
    for (const controller of [
      ...meta(MODULE_METADATA.CONTROLLERS),
      ...(dynamic?.controllers ?? []),
    ]) {
      controllers.add(controller as Type<unknown>);
    }
    [...meta(MODULE_METADATA.IMPORTS), ...(dynamic?.imports ?? [])]
      .filter(isModuleEntry)
      .forEach(visit);
  };
  visit(root);
  return [...controllers];
}

export interface ApiDocumentFixture {
  app: INestApplication;
  document: OpenAPIObject;
}

/**
 * The OpenAPI document of the real application: every controller of
 * `AppModule` with the production HTTP conventions, and every constructor
 * dependency replaced by an empty stub, so no database, cache or model is
 * needed. Close `app` after use.
 */
export async function buildApiDocument(): Promise<ApiDocumentFixture> {
  const moduleRef = await Test.createTestingModule({
    controllers: controllersOf(AppModule),
  })
    .useMocker(() => ({}))
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureHttpApplication(app);
  await app.init();
  return { app, document: createSwaggerDocument(app) };
}
