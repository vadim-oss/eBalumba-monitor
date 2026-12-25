import { Logger } from '@nestjs/common';
import type { Logger as TypeOrmLogger, QueryRunner } from 'typeorm';
import { serializeError } from '../common/logging/error-serialize';
import { redactSecretsInText } from '../common/logging/redact-sensitive';
import { truncateText } from '../common/logging/truncate.util';

const MAX_QUERY_CHARS = 500;

/**
 * A query slower than this is logged as `postgres_query_slow`; the data
 * source passes it to TypeORM as `maxQueryExecutionTime`.
 */
export const SLOW_QUERY_LOG_AFTER_MS = 2_000;

/**
 * Query parameters carry user and message data (texts, installation ids), so
 * only their number is logged, never their values.
 */
function parameterCount(parameters: unknown): number {
  if (Array.isArray(parameters)) {
    return parameters.length;
  }
  return parameters && typeof parameters === 'object'
    ? Object.keys(parameters).length
    : 0;
}

export type TypeOrmLogKind =
  'error' | 'warn' | 'info' | 'log' | 'schema' | 'migration';

/**
 * Failures, slow queries (over `SLOW_QUERY_LOG_AFTER_MS`) and migrations.
 * Schema-build output (one line per created table and foreign key) and
 * queries are left out.
 */
export const TYPEORM_LOG_KINDS: readonly TypeOrmLogKind[] = [
  'error',
  'warn',
  'migration',
];

/**
 * Routes TypeORM output through the Nest logger as structured lines. TypeORM
 * hands every message to a custom logger instance regardless of its
 * `logging` option, so this logger applies the enabled kinds itself.
 */
export class TypeOrmAppLogger implements TypeOrmLogger {
  private readonly enabled: ReadonlySet<TypeOrmLogKind>;

  constructor(
    private readonly logger = new Logger('TypeORM'),
    kinds: readonly TypeOrmLogKind[] = TYPEORM_LOG_KINDS,
  ) {
    this.enabled = new Set(kinds);
  }

  logQuery(): void {
    return;
  }

  logQueryError(
    error: string | Error,
    query: string,
    parameters?: unknown,
    _queryRunner?: QueryRunner,
  ): void {
    if (!this.enabled.has('error')) {
      return;
    }
    this.logger.error(
      JSON.stringify({
        event: 'postgres_query_failed',
        query: truncateText(redactSecretsInText(query), MAX_QUERY_CHARS),
        parameterCount: parameterCount(parameters),
        error: serializeError(
          typeof error === 'string' ? new Error(error) : error,
        ),
      }),
    );
  }

  logQuerySlow(
    time: number,
    query: string,
    parameters?: unknown,
    _queryRunner?: QueryRunner,
  ): void {
    if (!this.enabled.has('warn')) {
      return;
    }
    this.logger.warn(
      JSON.stringify({
        event: 'postgres_query_slow',
        durationMs: time,
        query: truncateText(redactSecretsInText(query), MAX_QUERY_CHARS),
        parameterCount: parameterCount(parameters),
      }),
    );
  }

  logSchemaBuild(message: string): void {
    if (this.enabled.has('schema')) {
      this.logger.log(message);
    }
  }

  logMigration(message: string): void {
    if (this.enabled.has('migration')) {
      this.logger.log(message);
    }
  }

  log(level: 'log' | 'info' | 'warn', message: unknown): void {
    if (!this.enabled.has(level)) {
      return;
    }
    const text =
      typeof message === 'string' ? message : JSON.stringify(message);
    if (level === 'warn') {
      this.logger.warn(text);
      return;
    }
    this.logger.log(text);
  }
}
