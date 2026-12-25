import { NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'net';
import { AppModule } from './app.module';
import { setupSwagger, SWAGGER_PATH } from './common/swagger/swagger.config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppLogger } from './common/logger/app-logger.service';
import { AppConfig } from './common/config/app-config.service';
import { configureHttpApplication } from './common/http/configure-http-application';

/**
 * Creates the application; `ApplicationBootstrap` (run during `init`) seeds,
 * builds indexes and starts providers, ingestion and workers in order, so the
 * HTTP port only opens on a fully prepared application.
 */
async function bootstrap() {
  const startedAt = Date.now();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  const logger = app.get(AppLogger);
  app.useLogger(logger);

  const appConfig = app.get(AppConfig);
  configureHttpApplication(app, { corsOrigins: appConfig.corsOrigins() });

  const swaggerEnabled = appConfig.swaggerEnabled();
  if (swaggerEnabled) {
    setupSwagger(app);
  }

  // Required so shutdown hooks (stopping the official alert provider, timers,
  // closing connections) run on Ctrl+C / container stop.
  app.enableShutdownHooks(['SIGINT', 'SIGTERM']);

  // HOST: the loopback for a host run, 0.0.0.0 inside the container.
  await app.listen(appConfig.port(), appConfig.host());
  logger.log(
    `Listening on ${listenAddress(app)} with routes under /api/v1` +
      (swaggerEnabled ? ` (Swagger UI at /${SWAGGER_PATH})` : '') +
      `, started in ${Date.now() - startedAt} ms`,
    'Bootstrap',
  );
}

/** `host:port` the HTTP server is bound to, e.g. `127.0.0.1:4100`. */
function listenAddress(app: NestExpressApplication): string {
  const address: AddressInfo | string | null = app.getHttpServer().address();
  if (address === null || typeof address === 'string') {
    return String(address);
  }
  const host =
    address.family === 'IPv6' ? `[${address.address}]` : address.address;
  return `${host}:${address.port}`;
}

bootstrap().catch((error: unknown) => {
  console.error('Backend failed to start:', error);
  process.exit(1);
});
