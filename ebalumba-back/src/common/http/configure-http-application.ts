import {
  ValidationPipe,
  VersioningType,
  type INestApplication,
} from '@nestjs/common';
import type { Server } from 'http';

/** Every route lives under `/api/v1/...`. */
export const API_PREFIX = 'api';

/**
 * How long an idle keep-alive connection stays open. It must exceed the idle
 * timeout of every client (Dart's `HttpClient` keeps sockets for 15 s), so
 * the client always drops an idle socket first and never sends a request on
 * a socket the server is closing.
 */
export const HTTP_KEEP_ALIVE_TIMEOUT_MS = 65_000;

/** Must exceed the keep-alive timeout (see Node's `server.headersTimeout`). */
export const HTTP_HEADERS_TIMEOUT_MS = HTTP_KEEP_ALIVE_TIMEOUT_MS + 1_000;

export interface HttpApplicationOptions {
  /** `CORS_ORIGINS`: `['*']` = any origin, empty = no CORS headers. */
  corsOrigins?: readonly string[];
}

/**
 * The HTTP conventions of the API: CORS, the `/api` prefix, URI versioning
 * with v1 as default, DTO validation with whitelisting and the keep-alive
 * timeouts of the HTTP server. Shared by
 * `main.ts` and the end-to-end specs so both serve the same API.
 *
 * CORS only concerns browsers on another origin: the native clients send no
 * `Origin` and the Swagger UI is served by this application, so with no
 * configured origins the API sends no CORS headers and browsers keep their
 * same-origin policy.
 */
export function configureHttpApplication(
  app: INestApplication,
  options: HttpApplicationOptions = {},
): void {
  const corsOrigins = options.corsOrigins ?? [];
  if (corsOrigins.length > 0) {
    app.enableCors({
      origin: corsOrigins.includes('*') ? '*' : [...corsOrigins],
    });
  }
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );
  const server = app.getHttpServer() as Server;
  server.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HTTP_HEADERS_TIMEOUT_MS;
}
