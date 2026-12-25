import type { DataSource } from 'typeorm';

/**
 * PostgreSQL integration tests may only create and drop their own `it_*`
 * schemas (or, for the migration spec, their own `it_*` database). Every
 * DROP/CREATE SCHEMA or DATABASE in a *.pg.integration.spec.ts goes through
 * these helpers, which refuse anything else (checked by
 * src/pg-integration-schema-guard.spec.ts and the pg-integration runner).
 *
 * How the specs get their tables: a spec binds a DataSource to its isolated
 * `it_*` schema with only the entities it exercises and calls
 * `dataSource.synchronize()`. That is the one place `synchronize` is used:
 * it builds a throwaway schema from a subset of entities in milliseconds,
 * which a migration history cannot (the migrations create every table and
 * the database-wide extensions). The application never synchronizes; its
 * schema is owned by `src/database/migrations`, and
 * `src/database/migrations.pg.integration.spec.ts` applies those
 * migrations to an empty `it_*` database and fails when they drift from the
 * entities, so the synchronized test schemas and the migrated production
 * schema describe the same tables.
 */
export const PG_INTEGRATION_SCHEMA_PATTERN = /^it_[a-z0-9_]+$/;

/**
 * Database-wide extensions the specs rely on. Tests never install them
 * (installing an extension acts on the whole database, not on an it_*
 * schema). The pg-integration runner (scripts/run-pg-integration-tests.cjs)
 * checks the same list before Jest starts;
 * src/pg-integration-schema-guard.spec.ts fails when the two differ.
 */
export const PG_INTEGRATION_REQUIRED_EXTENSIONS = [
  'postgis',
  'vector',
  'pg_trgm',
] as const;

/** Read-only: fails fast when a required extension is not installed. */
export async function assertPgIntegrationExtensions(
  dataSource: DataSource,
): Promise<void> {
  const rows = await dataSource.query<Array<{ extname: string }>>(
    'SELECT extname FROM pg_extension WHERE extname = ANY($1::text[])',
    [[...PG_INTEGRATION_REQUIRED_EXTENSIONS]],
  );
  const installed = new Set(rows.map((row) => row.extname));
  const missing = PG_INTEGRATION_REQUIRED_EXTENSIONS.filter(
    (name) => !installed.has(name),
  );
  if (missing.length > 0) {
    throw new Error(
      `PostgreSQL extension(s) missing: ${missing.join(', ')}. PG integration tests never install extensions; install them in the database first.`,
    );
  }
}

export function assertPgIntegrationSchema(schema: unknown): string {
  if (typeof schema !== 'string' || schema.trim() === '') {
    throw new Error('Refusing PG integration schema: the name is empty');
  }
  if (schema.trim().toLowerCase() === 'public') {
    throw new Error(
      'Refusing PG integration schema: public is never a test schema',
    );
  }
  if (!PG_INTEGRATION_SCHEMA_PATTERN.test(schema)) {
    throw new Error(
      `Refusing PG integration schema "${schema}": it must match ${String(PG_INTEGRATION_SCHEMA_PATTERN)}`,
    );
  }
  return schema;
}

/** The data source must be bound to the same verified test schema. */
function verifiedSchema(dataSource: DataSource, schema: string): string {
  const safe = assertPgIntegrationSchema(schema);
  const configured =
    'schema' in dataSource.options ? dataSource.options.schema : undefined;
  if (configured !== safe) {
    throw new Error(
      `Refusing PG integration schema "${safe}": the data source is bound to "${String(configured)}"`,
    );
  }
  return safe;
}

export async function dropPgIntegrationSchema(
  dataSource: DataSource,
  schema: string,
): Promise<void> {
  const safe = verifiedSchema(dataSource, schema);
  await dataSource.query(`DROP SCHEMA IF EXISTS "${safe}" CASCADE`);
}

export async function createPgIntegrationSchema(
  dataSource: DataSource,
  schema: string,
): Promise<void> {
  const safe = verifiedSchema(dataSource, schema);
  await dataSource.query(`CREATE SCHEMA "${safe}"`);
}

/**
 * A throwaway `it_*` database next to the configured one, for specs that need
 * a whole empty database (the migrations install database-wide extensions,
 * which must never touch the shared database). Needs the CREATEDB privilege.
 * The admin data source is connected to the configured database, which must
 * not be the one being created or dropped.
 */
function verifiedDatabase(admin: DataSource, database: string): string {
  const safe = assertPgIntegrationSchema(database);
  const configured =
    'database' in admin.options ? admin.options.database : undefined;
  if (configured === safe) {
    throw new Error(
      `Refusing PG integration database "${safe}": the admin data source is connected to it`,
    );
  }
  return safe;
}

export async function dropPgIntegrationDatabase(
  admin: DataSource,
  database: string,
): Promise<void> {
  const safe = verifiedDatabase(admin, database);
  await admin.query(`DROP DATABASE IF EXISTS "${safe}" WITH (FORCE)`);
}

export async function createPgIntegrationDatabase(
  admin: DataSource,
  database: string,
): Promise<void> {
  const safe = verifiedDatabase(admin, database);
  await admin.query(`CREATE DATABASE "${safe}"`);
}
