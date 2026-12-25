'use strict';

/**
 * Runs *.pg.integration.spec.ts against the configured PostgreSQL instance.
 * Ordinary `npm test` stays skipped/offline.
 *
 * Before Jest starts, a preflight prints the resolved connection (never the
 * password) and fails fast unless every spec works in exactly one `it_*`
 * schema or database, creates/drops it only through
 * test/pg-integration-schema.ts, runs no extension DDL itself, and the
 * required extensions are already installed in the configured database
 * (checked in a read-only transaction; the runner never installs them).
 */
process.env.POSTGRES_INTEGRATION_TEST = 'true';

const { spawnSync } = require('node:child_process');
const { readdirSync, readFileSync, statSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');

const ROOT = resolve(__dirname, '..');
const SCHEMA_PATTERN = /^it_[a-z0-9_]+$/;
/**
 * The same list as PG_INTEGRATION_REQUIRED_EXTENSIONS in
 * test/pg-integration-schema.ts; src/pg-integration-schema-guard.spec.ts
 * fails when the two differ.
 */
const REQUIRED_EXTENSIONS = ['postgis', 'vector', 'pg_trgm'];
const EXTENSION_DDL = /\b(CREATE|DROP|ALTER)\s+EXTENSION\b/i;
/** Application modules that connect and run migrations or seeds; PG specs must not load them. */
const FORBIDDEN_IMPORTS =
  /from '[^']*(database\.module|seed\.module|app\.module)'/;

function specFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return specFiles(path);
    }
    return name.endsWith('.pg.integration.spec.ts') ? [path] : [];
  });
}

/** Problems of one PG spec and the schema or database it declares. */
function checkSpec(file, source) {
  const problems = [];
  const declared = [...source.matchAll(/const (SCHEMA|DATABASE) = '([^']*)'/g)];
  if (declared.length !== 1) {
    problems.push(
      `${file}: expected exactly one SCHEMA or DATABASE, found ${declared.length}`,
    );
    return { problems, schema: null };
  }
  const [, kind, schema] = declared[0];
  if (
    !schema ||
    schema.toLowerCase() === 'public' ||
    !SCHEMA_PATTERN.test(schema)
  ) {
    problems.push(
      `${file}: "${schema}" is not an it_* test schema or database`,
    );
  }
  if (/\b(DROP|CREATE)\s+(SCHEMA|DATABASE)\b/i.test(source)) {
    problems.push(
      `${file}: raw DROP/CREATE SCHEMA or DATABASE; use test/pg-integration-schema.ts`,
    );
  }
  if (EXTENSION_DDL.test(source)) {
    problems.push(
      `${file}: extension DDL is database-wide and not allowed in PG integration tests`,
    );
  }
  if (FORBIDDEN_IMPORTS.test(source)) {
    problems.push(
      `${file}: imports a module that installs PostgreSQL extensions`,
    );
  }
  return { problems, schema: `${kind.toLowerCase()} ${schema} (${file})` };
}

function preflight() {
  const problems = [];
  const schemas = [];
  for (const path of specFiles(join(ROOT, 'src'))) {
    const file = relative(ROOT, path);
    const checked = checkSpec(file, readFileSync(path, 'utf8'));
    problems.push(...checked.problems);
    if (checked.schema) {
      schemas.push(checked.schema);
    }
  }
  const helper = readFileSync(
    join(ROOT, 'test', 'pg-integration-schema.ts'),
    'utf8',
  );
  if (EXTENSION_DDL.test(helper)) {
    problems.push(
      'test/pg-integration-schema.ts: extension DDL is not allowed',
    );
  }
  const connection = {
    host: envValue('POSTGRES_HOST') ?? '127.0.0.1',
    port: envValue('POSTGRES_PORT') ?? '5433',
    database: envValue('POSTGRES_DB'),
    user: envValue('POSTGRES_USER'),
  };
  console.log(
    `[pg-integration preflight] ${connection.user ?? '?'}@${connection.host}:${connection.port}/${connection.database ?? '?'}`,
  );
  for (const item of schemas) {
    console.log(`[pg-integration preflight] ${item}`);
  }
  if (!connection.database) {
    problems.push('POSTGRES_DB is not set');
  }
  failOn(problems);
  return connection;
}

/**
 * The trimmed value of an environment variable; undefined when unset or
 * blank, as the backend's env schema reads it (so the specs and this
 * preflight resolve the same connection).
 */
function envValue(name) {
  const value = (process.env[name] ?? '').trim();
  return value === '' ? undefined : value;
}

function failOn(problems) {
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`[pg-integration preflight] ${problem}`);
    }
    process.exit(1);
  }
}

/** Read-only: the required extensions must already exist; never installs them. */
async function assertExtensions(connection) {
  const { Client } = require('pg');
  const client = new Client({
    host: connection.host,
    port: Number(connection.port),
    user: connection.user,
    password: process.env.POSTGRES_PASSWORD,
    database: connection.database,
    application_name: 'ebalumba-pg-integration-preflight',
  });
  await client.connect();
  let installed;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    const { rows } = await client.query(
      'SELECT extname, extversion FROM pg_extension WHERE extname = ANY($1::text[])',
      [REQUIRED_EXTENSIONS],
    );
    await client.query('ROLLBACK');
    installed = new Map(rows.map((row) => [row.extname, row.extversion]));
  } finally {
    await client.end();
  }
  for (const name of REQUIRED_EXTENSIONS) {
    console.log(
      `[pg-integration preflight] extension ${name}: ${installed.get(name) ?? 'MISSING'}`,
    );
  }
  failOn(
    REQUIRED_EXTENSIONS.filter((name) => !installed.has(name)).map(
      (name) =>
        `extension ${name} is not installed; install it in the database first (the runner never installs extensions)`,
    ),
  );
}

async function main() {
  const connection = preflight();
  await assertExtensions(connection);
  const result = spawnSync(
    process.execPath,
    [
      require.resolve('jest/bin/jest'),
      '--runInBand',
      '--testPathPatterns=pg\\.integration\\.spec\\.ts',
      ...process.argv.slice(2),
    ],
    {
      cwd: ROOT,
      env: process.env,
      stdio: 'inherit',
    },
  );
  process.exit(result.status === null ? 1 : result.status);
}

main().catch((error) => {
  console.error(`[pg-integration preflight] ${error.message}`);
  process.exit(1);
});
