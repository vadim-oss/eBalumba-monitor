/**
 * Migration drift guard on a real PostgreSQL. Applies every migration to an
 * empty throwaway database, asserts that TypeORM's schema diff against the
 * entities is empty (what `npm run migration:generate` would write), checks
 * the objects the entities cannot describe, then reverts everything.
 *
 *   npm run test:pg-integration -- --testPathPatterns=migrations.pg
 */
import { DataSource } from 'typeorm';
import {
  createPgIntegrationDatabase,
  dropPgIntegrationDatabase,
} from '../../test/pg-integration-schema';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';
import { DATABASE_MIGRATIONS } from './database-migrations';
import {
  MIGRATIONS_TABLE,
  postgresDataSourceOptions,
} from './database-options';

const pgEnv = postgresIntegrationEnv();
const DATABASE = 'it_migrations';

/** Objects PostGIS itself installs into `public`. */
const EXTENSION_TABLES = ['spatial_ref_sys'];

interface NameRow {
  name: string;
}

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'database migrations',
  () => {
    let admin: DataSource;
    let dataSource: DataSource;

    const names = async (sql: string): Promise<string[]> =>
      (await dataSource.query<NameRow[]>(sql)).map((row) => row.name).sort();
    const publicTables = (): Promise<string[]> =>
      names(
        `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`,
      );
    const publicEnumTypes = (): Promise<string[]> =>
      names(
        `SELECT t.typname AS name FROM pg_type t
       JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = 'public' AND t.typtype = 'e'`,
      );
    const extensions = (): Promise<string[]> =>
      names(`SELECT extname AS name FROM pg_extension`);
    const indexDefinition = async (index: string): Promise<string> => {
      const rows = await dataSource.query<Array<{ indexdef: string }>>(
        `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = $1`,
        [index],
      );
      return rows[0]?.indexdef ?? '';
    };

    beforeAll(async () => {
      admin = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
      });
      await admin.initialize();
      await dropPgIntegrationDatabase(admin, DATABASE);
      await createPgIntegrationDatabase(admin, DATABASE);
      dataSource = new DataSource(
        postgresDataSourceOptions(
          {
            host: pgEnv.host,
            port: pgEnv.port,
            user: pgEnv.user ?? '',
            password: pgEnv.password ?? '',
            database: DATABASE,
          },
          'ebalumba-it-migrations',
        ),
      );
      await dataSource.initialize();
    }, 30_000);

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dataSource.destroy();
      }
      if (admin?.isInitialized) {
        await dropPgIntegrationDatabase(admin, DATABASE);
        await admin.destroy();
      }
    });

    it('starts from an empty database', async () => {
      expect(await publicTables()).toEqual([]);
      expect(await extensions()).toEqual(['plpgsql']);
    });

    it('applies every migration in order', async () => {
      const applied = await dataSource.runMigrations({ transaction: 'each' });

      expect(applied.map((migration) => migration.name)).toEqual(
        DATABASE_MIGRATIONS.map((migration) => migration.name),
      );
    }, 30_000);

    it('leaves nothing for migration:generate: the schema matches the entities', async () => {
      const diff = await dataSource.driver.createSchemaBuilder().log();

      expect(diff.upQueries.map((query) => query.query)).toEqual([]);
    });

    it('creates one table per entity and nothing else', async () => {
      const entityTables = dataSource.entityMetadatas
        .map((metadata) => metadata.tableName)
        .sort();

      expect(await publicTables()).toEqual(
        [...entityTables, MIGRATIONS_TABLE, ...EXTENSION_TABLES].sort(),
      );
    });

    it('installs the extensions the schema relies on', async () => {
      expect(await extensions()).toEqual(
        ['pg_trgm', 'plpgsql', 'postgis', 'vector'].sort(),
      );
    });

    it('creates the HNSW cosine index with explicit build parameters', async () => {
      const definition = await indexDefinition(
        'rag_experiences_embedding_hnsw_idx',
      );

      expect(definition).toContain('USING hnsw (embedding vector_cosine_ops)');
      expect(definition).toContain("m='16'");
      expect(definition).toContain("ef_construction='64'");
    });

    it('stores region outlines as PostGIS geometry with a GiST index', async () => {
      expect(await indexDefinition('regions_geometry_idx')).toContain(
        'USING gist (geometry)',
      );
      const columns = await dataSource.query<
        Array<{ column: string; type: string; srid: number }>
      >(
        `SELECT f_geometry_column AS column, type, srid FROM geometry_columns
         WHERE f_table_name = 'regions' ORDER BY f_geometry_column`,
      );
      expect(columns).toEqual([
        { column: 'center', type: 'POINT', srid: 4326 },
        { column: 'geometry', type: 'GEOMETRY', srid: 4326 },
      ]);
    });

    it('creates the trigram index over RAG canonical text', async () => {
      expect(
        await indexDefinition('rag_experiences_canonical_text_trgm_idx'),
      ).toContain('USING gin (canonical_text gin_trgm_ops)');
    });

    it('uses readable constraint and index names only', async () => {
      const generated = await names(
        `SELECT conname AS name FROM pg_constraint c
       JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = 'public' AND conname ~ '^(PK|FK|UQ|REL|CHK)_'
       UNION ALL
       SELECT indexname AS name FROM pg_indexes
       WHERE schemaname = 'public' AND indexname ~ '^(PK|IDX|UQ|REL)_'`,
      );

      expect(generated).toEqual([]);
    });

    it('reverts every migration back to an empty database', async () => {
      for (let index = 0; index < DATABASE_MIGRATIONS.length; index += 1) {
        await dataSource.undoLastMigration({ transaction: 'each' });
      }

      expect(await publicTables()).toEqual([MIGRATIONS_TABLE]);
      expect(await publicEnumTypes()).toEqual([]);
      expect(await extensions()).toEqual(['plpgsql']);
      expect(
        await dataSource.query<unknown[]>(`SELECT 1 FROM ${MIGRATIONS_TABLE}`),
      ).toEqual([]);
    }, 30_000);

    it('applies cleanly again after a full revert', async () => {
      await dataSource.runMigrations({ transaction: 'each' });
      const diff = await dataSource.driver.createSchemaBuilder().log();

      expect(diff.upQueries).toEqual([]);
    }, 30_000);
  },
);
