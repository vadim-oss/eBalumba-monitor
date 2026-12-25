import {
  LogLevel,
  Logger as TeleprotoLogger,
} from 'teleproto/extensions/Logger';
import { serializeError } from '../../common/logging/error-serialize';

/**
 * A teleproto logger that hands every record to the application logger, so
 * the client's output follows LOG_LEVEL and LOG_FORMAT instead of writing
 * coloured lines to stdout. Teleproto's chatty INFO records (connections,
 * data centres) are logged at debug level, its DEBUG records at verbose.
 */
export function teleprotoLogger(logger: {
  error(message: string): void;
  warn(message: string): void;
  debug(message: string): void;
  verbose(message: string): void;
}): TeleprotoLogger {
  const routed = new TeleprotoLogger(LogLevel.DEBUG);
  routed.handler = (record) => {
    const line = JSON.stringify({
      event: 'telegram_client_log',
      message: record.message,
      ...(record.error === undefined
        ? {}
        : { error: serializeError(record.error) }),
    });
    switch (record.level) {
      case LogLevel.ERROR:
        logger.error(line);
        return;
      case LogLevel.WARN:
        logger.warn(line);
        return;
      case LogLevel.INFO:
        logger.debug(line);
        return;
      default:
        logger.verbose(line);
    }
  };
  return routed;
}
