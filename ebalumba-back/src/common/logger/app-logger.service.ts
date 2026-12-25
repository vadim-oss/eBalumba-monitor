import { Injectable, ConsoleLogger, LoggerService } from '@nestjs/common';
import { AppConfig } from '../config/app-config.service';
import type { LoggingFormat } from '../config/env.schema';
import {
  JsonLogger,
  logMessageText,
  messageObjectFields,
} from './json-logger.service';
import { FileLogSink } from './file-log-sink';
import { resolveLogFilePath } from './log-file-path';
import { AppLogLevel, effectiveLogLevel, isLogLevelEnabled } from './log-level';
import {
  redactSecretsInText,
  redactSensitive,
} from '../logging/redact-sensitive';

/**
 * Application-wide Nest logger: JSON or plain console output plus an
 * optional rotated file copy. Lines more detailed than `LOG_LEVEL` are
 * dropped, and Nest's startup chatter counts as `verbose`. Messages and
 * traces carry untrusted text (request bodies, provider errors), so
 * credentials are redacted from every line (`redactSensitive`).
 */
@Injectable()
export class AppLogger implements LoggerService {
  private readonly format: LoggingFormat;
  private readonly level: AppLogLevel;
  private readonly plain = new ConsoleLogger('Ebalumba');
  /** Copy of every line in LOG_FILE_PATH (rotated by size), when set. */
  private readonly file: FileLogSink | null;

  constructor(
    appConfig: AppConfig,
    private readonly json: JsonLogger,
  ) {
    this.format = appConfig.logging.format();
    this.level = appConfig.logging.level();
    const filePath = resolveLogFilePath(appConfig.logging.filePath());
    this.file = filePath
      ? new FileLogSink({
          path: filePath,
          maxBytes: appConfig.logging.fileMaxBytes(),
          maxFiles: appConfig.logging.fileMaxFiles(),
        })
      : null;
  }

  log(message: unknown, context?: string): void {
    this.delegate('log', message, context);
  }

  error(rawMessage: unknown, rawTrace?: string, context?: string): void {
    const message = redactMessage(rawMessage);
    const trace =
      rawTrace === undefined ? undefined : redactSecretsInText(rawTrace);
    this.toFile('error', message, context, trace);
    if (this.format === 'json') {
      this.json.error(message, trace, context);
      return;
    }
    this.plain.error(message, trace, context);
  }

  warn(message: unknown, context?: string): void {
    this.delegate('warn', message, context);
  }

  debug(message: unknown, context?: string): void {
    this.delegate('debug', message, context);
  }

  verbose(message: unknown, context?: string): void {
    this.delegate('verbose', message, context);
  }

  private delegate(
    requested: 'log' | 'warn' | 'debug' | 'verbose',
    rawMessage: unknown,
    context?: string,
  ): void {
    const level = effectiveLogLevel(requested, context);
    if (!isLogLevelEnabled(this.level, level)) {
      return;
    }
    const message = redactMessage(rawMessage);
    this.toFile(level === 'log' ? 'info' : level, message, context);
    if (this.format === 'json') {
      this.json[level](message, context);
      return;
    }
    this.plain[level](message, context);
  }

  private toFile(
    level: string,
    message: unknown,
    context?: string,
    trace?: string,
  ): void {
    if (!this.file) {
      return;
    }
    this.file.write(
      JSON.stringify({
        ts: new Date().toISOString(),
        level,
        context,
        message: logMessageText(message),
        trace,
      }),
    );
  }
}

/** The message with credentials removed; an Error keeps its class and stack. */
function redactMessage(message: unknown): unknown {
  if (message instanceof Error) {
    const copy = new Error(redactSecretsInText(message.message));
    copy.name = message.name;
    copy.stack =
      message.stack === undefined
        ? undefined
        : redactSecretsInText(message.stack);
    return copy;
  }
  const fields = messageObjectFields(message);
  return fields
    ? JSON.stringify(redactSensitive(fields))
    : redactSensitive(message);
}
