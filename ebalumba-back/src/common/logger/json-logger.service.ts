import { Injectable, LoggerService } from '@nestjs/common';

/** Fields every JSON line starts with; a message object cannot replace them. */
const LINE_FIELDS = new Set(['ts', 'level', 'context', 'trace']);

/**
 * The fields of a message that is the JSON text of a plain object (most
 * call sites log `JSON.stringify({ event, ... })`); null for any other text.
 */
export function messageObjectFields(
  message: unknown,
): Record<string, unknown> | null {
  if (typeof message !== 'string' || !message.startsWith('{')) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(message);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The `message` field of a log line: stack of an Error, text as is, else JSON. */
export function logMessageText(message: unknown): string {
  if (message instanceof Error) {
    return message.stack ?? message.message;
  }
  if (typeof message === 'string') {
    return message;
  }
  try {
    return JSON.stringify(message);
  } catch {
    return String(message);
  }
}

@Injectable()
export class JsonLogger implements LoggerService {
  log(message: unknown, context?: string): void {
    this.write('info', message, context);
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.write('error', message, context, trace);
  }

  warn(message: unknown, context?: string): void {
    this.write('warn', message, context);
  }

  debug(message: unknown, context?: string): void {
    this.write('debug', message, context);
  }

  verbose(message: unknown, context?: string): void {
    this.write('verbose', message, context);
  }

  /**
   * One JSON line. A message that is the JSON text of an object (or an
   * object) is merged into the line, so its fields (`event`, ids, counts)
   * sit at the top level instead of inside an encoded string; any other
   * message is the `message` field.
   */
  private write(
    level: string,
    message: unknown,
    context?: string,
    trace?: string,
  ): void {
    const fields =
      messageObjectFields(message) ?? (isPlainObject(message) ? message : null);
    const payload = {
      ts: new Date().toISOString(),
      level,
      context,
      ...(fields
        ? Object.fromEntries(
            Object.entries(fields).filter(([key]) => !LINE_FIELDS.has(key)),
          )
        : { message: logMessageText(message) }),
      trace,
    };
    const line = `${JSON.stringify(payload)}\n`;
    if (level === 'error') {
      process.stderr.write(line);
      return;
    }
    process.stdout.write(line);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Error)
  );
}
