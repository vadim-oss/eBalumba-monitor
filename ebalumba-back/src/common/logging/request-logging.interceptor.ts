import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { SSE_METADATA } from '@nestjs/common/constants';
import { AppConfig } from '../config/app-config.service';
import { Request, Response } from 'express';
import { Observable, throwError } from 'rxjs';
import { catchError, finalize, tap } from 'rxjs/operators';
import { AppLogger } from '../logger/app-logger.service';
import { serializeForLog } from './truncate.util';
import { redactSecretsInText, redactSensitive } from './redact-sensitive';

const REQUEST_BODY_MAX_LENGTH = 255;
const RESPONSE_BODY_MAX_LENGTH = 512;
export const SLOW_REQUEST_LOG_AFTER_MS = 20_000;

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  private readonly contextName = RequestLoggingInterceptor.name;

  constructor(
    private readonly appConfig: AppConfig,
    private readonly logger: AppLogger,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.isEnabled()) {
      return next.handle();
    }

    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const startedAt = Date.now();

    if (isSseHandler(context)) {
      return next.handle().pipe(
        catchError((error: unknown) => {
          this.logFailure(request, response, startedAt, error);
          return throwError(() => error);
        }),
      );
    }

    const requestBody = requestBodyForLog(request);
    const slowTimer = setTimeout(() => {
      this.logSlowRequest(request, startedAt, requestBody);
    }, SLOW_REQUEST_LOG_AFTER_MS);
    slowTimer.unref?.();

    return next.handle().pipe(
      tap((data) => {
        this.logRequest({
          request,
          response,
          startedAt,
          requestBody,
          responseBody: serializeForLog(
            redactSensitive(data),
            RESPONSE_BODY_MAX_LENGTH,
          ),
        });
      }),
      catchError((error: unknown) => {
        this.logFailure(request, response, startedAt, error);
        return throwError(() => error);
      }),
      finalize(() => {
        clearTimeout(slowTimer);
      }),
    );
  }

  private isEnabled(): boolean {
    return this.appConfig.logging.requestsEnabled();
  }

  private logSlowRequest(
    request: Request,
    startedAt: number,
    requestBody: string | null,
  ): void {
    this.logger.warn(
      {
        event: 'api_request_slow',
        method: request.method,
        path: request.originalUrl,
        durationMs: Date.now() - startedAt,
        requestBody,
        responseBody: null,
      },
      this.contextName,
    );
  }

  /**
   * The request line of a failed request: status, duration, bodies and the
   * error message. The error itself (stack, cause, driver fields) is logged
   * once, by `HttpUnhandledExceptionFilter`.
   */
  private logFailure(
    request: Request,
    response: Response,
    startedAt: number,
    error: unknown,
  ): void {
    this.logRequest({
      request,
      response,
      startedAt,
      requestBody: requestBodyForLog(request),
      responseBody: serializeForLog(
        this.extractErrorBody(error),
        RESPONSE_BODY_MAX_LENGTH,
      ),
      statusCode: error instanceof HttpException ? error.getStatus() : 500,
      error: redactSecretsInText(
        error instanceof Error ? error.message : String(error),
      ),
    });
  }

  private extractErrorBody(error: unknown): unknown {
    if (error instanceof HttpException) {
      return error.getResponse();
    }
    return {
      message: redactSecretsInText(
        error instanceof Error ? error.message : String(error),
      ),
    };
  }

  private logRequest(input: {
    request: Request;
    response: Response;
    startedAt: number;
    requestBody: string | null;
    responseBody: string | null;
    statusCode?: number;
    error?: string;
  }): void {
    const durationMs = Date.now() - input.startedAt;
    const payload = {
      event: 'api_request',
      method: input.request.method,
      path: input.request.originalUrl,
      statusCode: input.statusCode ?? input.response.statusCode,
      durationMs,
      requestBody: input.requestBody,
      responseBody: input.responseBody,
      ...(input.error ? { error: input.error } : {}),
    };

    if (input.error) {
      this.logger.warn(payload, this.contextName);
      return;
    }

    this.logger.log(payload, this.contextName);
  }
}

/** A route declared with `@Sse()`: its emissions are a stream, not one response. */
function isSseHandler(context: ExecutionContext): boolean {
  return Reflect.getMetadata(SSE_METADATA, context.getHandler()) === true;
}

function requestBodyForLog(request: Request): string | null {
  return serializeForLog(
    redactSensitive(request.body),
    REQUEST_BODY_MAX_LENGTH,
  );
}
