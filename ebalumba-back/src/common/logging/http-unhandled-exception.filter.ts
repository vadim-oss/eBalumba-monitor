import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AppConfig } from '../config/app-config.service';
import { AppLogger } from '../logger/app-logger.service';
import { serializeError } from './error-serialize';
import { redactSecretsInText, redactSensitive } from './redact-sensitive';

export const INTERNAL_SERVER_ERROR_MESSAGE = 'Internal server error';

/**
 * Logs every exception that reaches the HTTP layer and answers it. An
 * `HttpException` is sent as it is. Anything else is a 500 whose body names
 * no internals (database text, file paths, driver codes); outside
 * `NODE_ENV=production` the body additionally carries the exception message
 * under `detail` for local debugging. The full detail is always in the log.
 */
@Catch()
@Injectable()
export class HttpUnhandledExceptionFilter implements ExceptionFilter {
  constructor(
    private readonly logger: AppLogger,
    private readonly appConfig: AppConfig,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const isHttpException = exception instanceof HttpException;
    const statusCode = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const serialized = serializeError(exception);

    const payload = redactSensitive({
      event: 'unhandled_exception',
      method: request.method,
      path: request.originalUrl,
      statusCode,
      name: serialized.name,
      message: serialized.message,
      code: serialized.code,
      syscall: serialized.syscall,
      errno: serialized.errno,
      query: serialized.query,
      cause: serialized.cause,
      ...(statusCode >= 500 ? { stack: serialized.stack } : {}),
    });

    if (statusCode >= 500) {
      this.logger.error(
        payload,
        serialized.stack,
        HttpUnhandledExceptionFilter.name,
      );
    } else {
      this.logger.warn(payload, HttpUnhandledExceptionFilter.name);
    }

    if (response.headersSent) {
      return;
    }

    response
      .status(statusCode)
      .json(
        isHttpException
          ? exception.getResponse()
          : this.internalErrorBody(serialized.message),
      );
  }

  private internalErrorBody(detail: string): Record<string, unknown> {
    const body = {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: INTERNAL_SERVER_ERROR_MESSAGE,
    };
    return this.appConfig.nodeEnv() === 'production'
      ? body
      : { ...body, detail: redactSecretsInText(detail) };
  }
}
