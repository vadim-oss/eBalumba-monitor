import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import {
  assertPgIntegrationExtensions,
  assertPgIntegrationSchema,
  createPgIntegrationDatabase,
  dropPgIntegrationDatabase,
  dropPgIntegrationSchema,
  PG_INTEGRATION_REQUIRED_EXTENSIONS,
} from '../test/pg-integration-schema';

const SRC = __dirname;
const ROOT = join(SRC, '..');
const EXTENSION_DDL = /\b(CREATE|DROP|ALTER)\s+EXTENSION\b/i;
/** Application modules that connect and run migrations or seeds. */
const EXTENSION_INSTALLERS =
  /from '[^']*(database\.module|seed\.module|app\.module)'/;

function pgIntegrationSpecs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return pgIntegrationSpecs(path);
    }
    return name.endsWith('.pg.integration.spec.ts') ? [path] : [];
  });
}

describe('PostgreSQL integration schema guard', () => {
  it.each([
    '',
    '   ',
    'public',
    'PUBLIC',
    'rag',
    'it_',
    'it_Rag',
    'it_rag;drop',
    undefined,
  ])('refuses %p', (schema) => {
    expect(() => assertPgIntegrationSchema(schema)).toThrow(/Refusing/);
  });

  it('accepts an it_ schema', () => {
    expect(assertPgIntegrationSchema('it_rag_experiences')).toBe(
      'it_rag_experiences',
    );
  });

  it('refuses to drop a schema the data source is not bound to', async () => {
    const query = jest.fn();
    const dataSource = { options: { schema: 'public' }, query } as never;

    await expect(
      dropPgIntegrationSchema(dataSource, 'it_rag_x'),
    ).rejects.toThrow(/bound to "public"/);
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses to create or drop the database the admin connection uses', async () => {
    const query = jest.fn();
    const admin = { options: { database: 'it_migrations' }, query } as never;

    await expect(
      createPgIntegrationDatabase(admin, 'it_migrations'),
    ).rejects.toThrow(/admin data source is connected to it/);
    await expect(dropPgIntegrationDatabase(admin, 'ebalumba')).rejects.toThrow(
      /Refusing/,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it('drops an it_ database with forced disconnect', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const admin = { options: { database: 'ebalumba' }, query } as never;

    await dropPgIntegrationDatabase(admin, 'it_migrations');

    expect(query).toHaveBeenCalledWith(
      'DROP DATABASE IF EXISTS "it_migrations" WITH (FORCE)',
    );
  });

  it('every PG integration spec uses an it_ schema or database and only the guarded DDL helpers', () => {
    const specs = pgIntegrationSpecs(SRC);
    expect(specs.length).toBeGreaterThan(0);
    for (const path of specs) {
      const source = readFileSync(path, 'utf8');
      const file = relative(SRC, path);
      const schemas = [
        ...source.matchAll(/const (?:SCHEMA|DATABASE) = '([^']*)'/g),
      ].map((match) => match[1]);
      expect({ file, schemas: schemas.length }).toEqual({ file, schemas: 1 });
      expect(() => assertPgIntegrationSchema(schemas[0])).not.toThrow();
      expect({
        file,
        rawDdl: /\b(DROP|CREATE)\s+(SCHEMA|DATABASE)\b/i.test(source),
      }).toEqual({
        file,
        rawDdl: false,
      });
    }
  });

  it('no PG integration spec or helper runs database-wide extension DDL', () => {
    const helper = readFileSync(
      join(ROOT, 'test', 'pg-integration-schema.ts'),
      'utf8',
    );
    const files = [
      ...pgIntegrationSpecs(SRC).map((path) => ({
        file: relative(SRC, path),
        source: readFileSync(path, 'utf8'),
      })),
      { file: 'test/pg-integration-schema.ts', source: helper },
    ];
    for (const { file, source } of files) {
      expect({ file, extensionDdl: EXTENSION_DDL.test(source) }).toEqual({
        file,
        extensionDdl: false,
      });
      expect({
        file,
        installerImport: EXTENSION_INSTALLERS.test(source),
      }).toEqual({
        file,
        installerImport: false,
      });
    }
  });

  it.each([
    [
      "await dataSource.query('CREATE EXTENSION IF NOT EXISTS vector');",
      EXTENSION_DDL,
    ],
    ['q(`drop extension postgis`)', EXTENSION_DDL],
    ["import { AppModule } from '../app.module';", EXTENSION_INSTALLERS],
    [
      "import { DatabaseModule } from '../database/database.module';",
      EXTENSION_INSTALLERS,
    ],
  ])('detects %s', (snippet, pattern) => {
    expect(pattern.test(snippet)).toBe(true);
  });

  it('the runner checks the same required extensions as the helper', () => {
    const runner = readFileSync(
      join(ROOT, 'scripts', 'run-pg-integration-tests.cjs'),
      'utf8',
    );
    const declared = /const REQUIRED_EXTENSIONS = \[([^\]]*)\]/.exec(
      runner,
    )?.[1];

    expect(
      declared?.match(/'([^']+)'/g)?.map((item) => item.slice(1, -1)),
    ).toEqual([...PG_INTEGRATION_REQUIRED_EXTENSIONS]);
  });

  it('fails fast on a missing extension using a read-only query', async () => {
    const query = jest.fn(async () => [{ extname: 'postgis' }]);

    await expect(
      assertPgIntegrationExtensions({ query } as never),
    ).rejects.toThrow(/missing: vector.*never install/);
    expect(query).toHaveBeenCalledTimes(1);
    expect(String((query.mock.calls[0] as unknown[])[0])).toMatch(
      /^SELECT extname FROM pg_extension/,
    );
  });
});
