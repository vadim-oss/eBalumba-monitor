import { CallHandler, ExecutionContext, Sse } from '@nestjs/common';
import { of, Subject, throwError } from 'rxjs';
import { REDACTED } from './redact-sensitive';
import {
  RequestLoggingInterceptor,
  SLOW_REQUEST_LOG_AFTER_MS,
} from './request-logging.interceptor';
import { AppConfig } from '../config/app-config.service';
import { AppLogger } from '../logger/app-logger.service';

class Handlers {
  plain(): void {}

  @Sse()
  stream(): void {}
}

function createContext(
  path: string,
  options: { sse?: boolean; body?: unknown } = {},
): ExecutionContext {
  const handlers = Handlers.prototype as unknown as Record<
    'plain' | 'stream',
    () => void
  >;
  return {
    getType: () => 'http',
    getHandler: () => (options.sse ? handlers.stream : handlers.plain),
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'GET',
        originalUrl: path,
        path,
        headers: {},
        body: options.body,
      }),
      getResponse: () => ({ statusCode: 200 }),
    }),
  } as unknown as ExecutionContext;
}

describe('RequestLoggingInterceptor', () => {
  let log: jest.Mock;
  let warn: jest.Mock;
  let interceptor: RequestLoggingInterceptor;

  beforeEach(() => {
    log = jest.fn();
    warn = jest.fn();
    interceptor = new RequestLoggingInterceptor(
      {
        logging: { requestsEnabled: () => true },
      } as unknown as AppConfig,
      { log, warn } as unknown as AppLogger,
    );
  });

  it('logs ordinary API requests', (done) => {
    interceptor
      .intercept(createContext('/api/v1/threats/current'), {
        handle: () => of({ items: [] }),
      } as CallHandler)
      .subscribe({
        complete: () => {
          expect(log).toHaveBeenCalledWith(
            expect.objectContaining({
              event: 'api_request',
              path: '/api/v1/threats/current',
            }),
            'RequestLoggingInterceptor',
          );
          done();
        },
      });
  });

  it('does not log SSE stream emissions', (done) => {
    interceptor
      .intercept(createContext('/api/v1/stream', { sse: true }), {
        handle: () => of({ type: 'heartbeat' }, { type: 'heartbeat' }),
      } as CallHandler)
      .subscribe({
        complete: () => {
          expect(log).not.toHaveBeenCalled();
          done();
        },
      });
  });

  it('still logs SSE failures', (done) => {
    interceptor
      .intercept(createContext('/api/v1/stream', { sse: true }), {
        handle: () => throwError(() => new Error('socket hang up')),
      } as CallHandler)
      .subscribe({
        error: () => {
          expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({
              event: 'api_request',
              path: '/api/v1/stream',
              error: 'socket hang up',
            }),
            'RequestLoggingInterceptor',
          );
          // The exception filter logs the error details; the request line
          // does not repeat them.
          const [[line]] = warn.mock.calls as unknown[][];
          expect(line).not.toHaveProperty('errorDetails');
          done();
        },
      });
  });

  it('logs an in-flight request after 20s and still logs the later response', () => {
    jest.useFakeTimers();
    const pending = new Subject<unknown>();
    interceptor
      .intercept(createContext('/api/v1/threats/current'), {
        handle: () => pending.asObservable(),
      } as CallHandler)
      .subscribe();

    jest.advanceTimersByTime(SLOW_REQUEST_LOG_AFTER_MS - 1);
    expect(warn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'api_request_slow',
        path: '/api/v1/threats/current',
        durationMs: SLOW_REQUEST_LOG_AFTER_MS,
        responseBody: null,
      }),
      'RequestLoggingInterceptor',
    );

    pending.next({ items: [] });
    pending.complete();
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'api_request',
        path: '/api/v1/threats/current',
      }),
      'RequestLoggingInterceptor',
    );
    jest.useRealTimers();
  });

  it('redacts secret-bearing body fields before logging', (done) => {
    interceptor
      .intercept(
        createContext('/api/v1/official-alerts/webhook', {
          body: {
            regionCode: 'LAKESHIRE',
            apiKey: 'k-1',
            nested: { token: 't' },
          },
        }),
        { handle: () => of({ ok: true, secret: 's' }) } as CallHandler,
      )
      .subscribe({
        complete: () => {
          expect(log).toHaveBeenCalledWith(
            expect.objectContaining({
              requestBody: JSON.stringify({
                regionCode: 'LAKESHIRE',
                apiKey: REDACTED,
                nested: { token: REDACTED },
              }),
              responseBody: JSON.stringify({ ok: true, secret: REDACTED }),
            }),
            'RequestLoggingInterceptor',
          );
          done();
        },
      });
  });

  it('does not log a slow request when the response arrives earlier', () => {
    jest.useFakeTimers();
    interceptor
      .intercept(createContext('/api/v1/threats/current'), {
        handle: () => of({ items: [] }),
      } as CallHandler)
      .subscribe();
    jest.advanceTimersByTime(SLOW_REQUEST_LOG_AFTER_MS);
    expect(warn).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });
});
