import type { DataSourceOptions } from 'typeorm';
import { parseEnvSubset } from '../common/config/env.schema';
import { DATABASE_ENTITIES } from './database-entities';
import { DATABASE_MIGRATIONS } from './database-migrations';
import { ReadableNamingStrategy } from './naming/readable-naming.strategy';
import {
  SLOW_QUERY_LOG_AFTER_MS,
  TYPEORM_LOG_KINDS,
  TypeOrmAppLogger,
} from './typeorm-app.logger';

export type PostgresDataSourceOptions = Extract<
  DataSourceOptions,
  { type: 'postgres' }
>;

/** Table in which TypeORM records the applied migrations. */
export const MIGRATIONS_TABLE = 'schema_migrations';

export interface PostgresConnectionSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

/** Connection settings from the validated `POSTGRES_*` variables. */
export function postgresConnectionFromEnv(
  source?: Readonly<Record<string, string | undefined>>,
): PostgresConnectionSettings {
  const env = parseEnvSubset(
    [
      'POSTGRES_HOST',
      'POSTGRES_PORT',
      'POSTGRES_USER',
      'POSTGRES_PASSWORD',
      'POSTGRES_DB',
    ],
    source,
  );
  return {
    host: env.POSTGRES_HOST,
    port: env.POSTGRES_PORT,
    user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD,
    database: env.POSTGRES_DB,
  };
}

/**
 * The one TypeORM configuration shared by the application, the migration CLI
 * (`data-source.ts`) and the migration drift spec, so all three see the same
 * entities, names and migrations.
 *
 * The schema is owned by the versioned migrations: `synchronize` is off, and
 * TypeORM does not install extensions on connect (`installExtensions: false`)
 * because the initial migration creates them. UUID defaults use the built-in
 * `gen_random_uuid()` (the `pgcrypto` setting), which needs no extension on
 * PostgreSQL 13+. Migrations are applied explicitly by the database bootstrap
 * phase or the CLI, never implicitly on connect.
 */
export function postgresDataSourceOptions(
  connection: PostgresConnectionSettings,
  applicationName = 'ebalumba-back',
): PostgresDataSourceOptions {
  return {
    type: 'postgres',
    host: connection.host,
    port: connection.port,
    username: connection.user,
    password: connection.password,
    database: connection.database,
    entities: [...DATABASE_ENTITIES],
    migrations: [...DATABASE_MIGRATIONS],
    migrationsTableName: MIGRATIONS_TABLE,
    migrationsTransactionMode: 'each',
    migrationsRun: false,
    synchronize: false,
    installExtensions: false,
    uuidExtension: 'pgcrypto',
    namingStrategy: new ReadableNamingStrategy(),
    logging: [...TYPEORM_LOG_KINDS],
    logger: new TypeOrmAppLogger(),
    maxQueryExecutionTime: SLOW_QUERY_LOG_AFTER_MS,
    extra: {
      application_name: applicationName,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    },
  };
}
