import { Global, Module } from '@nestjs/common';
import { AppConfig } from './config/app-config.service';
import { AppLogger } from './logger/app-logger.service';
import { JsonLogger } from './logger/json-logger.service';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { RequestLoggingInterceptor } from './logging/request-logging.interceptor';
import { HttpUnhandledExceptionFilter } from './logging/http-unhandled-exception.filter';

/**
 * Cross-cutting infrastructure: typed configuration (`AppConfig`), the JSON
 * logger, request logging and the unhandled-exception filter. Global because
 * every module reads configuration and logs; it holds no domain logic.
 */
@Global()
@Module({
  providers: [
    AppConfig,
    JsonLogger,
    AppLogger,
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLoggingInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: HttpUnhandledExceptionFilter,
    },
  ],
  exports: [AppConfig, AppLogger, JsonLogger],
})
export class CommonModule {}
