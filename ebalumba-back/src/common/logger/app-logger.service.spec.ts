import type { AppConfig } from '../config/app-config.service';
import { AppLogger } from './app-logger.service';
import type { JsonLogger } from './json-logger.service';

function jsonAppLogger() {
  const json = {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  };
  const appConfig = {
    logging: {
      format: () => 'json',
      level: () => 'debug',
      filePath: () => '',
      fileMaxBytes: () => 1,
      fileMaxFiles: () => 1,
    },
  } as unknown as AppConfig;
  return {
    logger: new AppLogger(appConfig, json as unknown as JsonLogger),
    json,
  };
}

describe('AppLogger redaction', () => {
  const key = 'AIzaabcdefghijklmnopqrstuvwxyz012345';

  it('redacts credential fields of a JSON message and keys in free text', () => {
    const { logger, json } = jsonAppLogger();

    logger.log(JSON.stringify({ event: 'x', password: 'hunter2' }), 'Ctx');
    logger.warn(`provider said key=${key}`, 'Ctx');

    expect(json.log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'x', password: '[redacted]' }),
      'Ctx',
    );
    expect(json.warn).toHaveBeenCalledWith(
      'provider said key=[redacted]',
      'Ctx',
    );
  });

  it('redacts an error message, its stack and the trace', () => {
    const { logger, json } = jsonAppLogger();

    logger.error(new Error(`failed with ${key}`), `at call ${key}`, 'Ctx');

    const [message, trace] = json.error.mock.calls[0] as [Error, string];
    expect(message.message).toBe('failed with [redacted]');
    expect(message.stack).not.toContain(key);
    expect(trace).toBe('at call [redacted]');
  });

  it('drops lines more detailed than LOG_LEVEL', () => {
    const { logger, json } = jsonAppLogger();

    logger.verbose('noise', 'Ctx');

    expect(json.verbose).not.toHaveBeenCalled();
  });
});
