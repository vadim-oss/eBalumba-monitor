import { ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';
import {
  HttpUnhandledExceptionFilter,
  INTERNAL_SERVER_ERROR_MESSAGE,
} from './http-unhandled-exception.filter';
import { AppConfig } from '../config/app-config.service';
import type { NodeEnv } from '../config/env.schema';
import { AppLogger } from '../logger/app-logger.service';

function createHost(response: {
  headersSent: boolean;
  status: jest.Mock;
  json: jest.Mock;
}): ArgumentsHost {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({
        method: 'POST',
        originalUrl: '/api/v1/demo/messages/replay/src-1',
      }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

function createResponse(headersSent = false) {
  const json = jest.fn();
  return {
    headersSent,
    status: jest.fn().mockReturnValue({ json }),
    json,
  };
}

function stringContaining(expected: string): unknown {
  return expect.stringContaining(expected);
}

function createLogger(): {
  logger: AppLogger;
  logError: jest.Mock;
  logWarn: jest.Mock;
} {
  const logError = jest.fn();
  const logWarn = jest.fn();
  const logger = { error: logError, warn: logWarn } as unknown as AppLogger;
  return { logger, logError, logWarn };
}

function createFilter(nodeEnv: NodeEnv = 'development') {
  const { logger, logError, logWarn } = createLogger();
  const appConfig = { nodeEnv: () => nodeEnv } as unknown as AppConfig;
  return {
    filter: new HttpUnhandledExceptionFilter(logger, appConfig),
    logError,
    logWarn,
  };
}

const DATABASE_ERROR_TEXT =
  'duplicate key value violates unique constraint "user_threat_preferences_installation_id_threat_type_key"';

describe('HttpUnhandledExceptionFilter', () => {
  it('logs syscall details and stack for a 500 ECONNRESET', () => {
    const { filter, logError } = createFilter();
    const response = createResponse();
    const error = Object.assign(new Error('read ECONNRESET'), {
      code: 'ECONNRESET',
      syscall: 'read',
      errno: -4077,
    });

    filter.catch(error, createHost(response));

    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'unhandled_exception',
        method: 'POST',
        path: '/api/v1/demo/messages/replay/src-1',
        statusCode: 500,
        message: 'read ECONNRESET',
        code: 'ECONNRESET',
        syscall: 'read',
        stack: stringContaining('Error: read ECONNRESET'),
      }),
      expect.stringContaining('Error: read ECONNRESET'),
      'HttpUnhandledExceptionFilter',
    );
    expect(response.status).toHaveBeenCalledWith(
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  });

  it('answers a 500 with a generic body plus the detail outside production', () => {
    const { filter, logError } = createFilter('development');
    const response = createResponse();

    filter.catch(new Error(DATABASE_ERROR_TEXT), createHost(response));

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      statusCode: 500,
      message: INTERNAL_SERVER_ERROR_MESSAGE,
      detail: DATABASE_ERROR_TEXT,
    });
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ message: DATABASE_ERROR_TEXT }),
      expect.anything(),
      'HttpUnhandledExceptionFilter',
    );
  });

  it('answers a 500 with the generic body only in production, and keeps the detail in the log', () => {
    const { filter, logError } = createFilter('production');
    const response = createResponse();

    filter.catch(new Error(DATABASE_ERROR_TEXT), createHost(response));

    expect(response.json).toHaveBeenCalledWith({
      statusCode: 500,
      message: INTERNAL_SERVER_ERROR_MESSAGE,
    });
    expect(JSON.stringify(response.json.mock.calls)).not.toContain(
      'unique constraint',
    );
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ message: DATABASE_ERROR_TEXT }),
      expect.anything(),
      'HttpUnhandledExceptionFilter',
    );
  });

  it('does not treat client HttpExceptions as 500 diagnostics', () => {
    const { filter, logError, logWarn } = createFilter();
    const response = createResponse();

    filter.catch(
      new HttpException('bad request', HttpStatus.BAD_REQUEST),
      createHost(response),
    );

    expect(logWarn).toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(response.json).toHaveBeenCalledWith('bad request');
  });

  it('only logs when the response headers are already sent', () => {
    const { filter, logError } = createFilter();
    const response = createResponse(true);

    filter.catch(new Error('stream closed'), createHost(response));

    expect(logError).toHaveBeenCalled();
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
  });

  it('rethrows outside the HTTP context', () => {
    const { filter } = createFilter();
    const host = { getType: () => 'rpc' } as unknown as ArgumentsHost;

    expect(() => filter.catch(new Error('not http'), host)).toThrow('not http');
  });
});
