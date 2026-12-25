import { readdirSync } from 'fs';
import { join } from 'path';
import { DATABASE_MIGRATIONS } from './database-migrations';
import { INITIAL_SCHEMA_PARTS } from './migrations/1791412305082-InitialSchema';

const MIGRATION_FILE = /^(\d{13})-([A-Za-z0-9]+)\.ts$/;

describe('DATABASE_MIGRATIONS', () => {
  const files = readdirSync(join(__dirname, 'migrations'))
    .map((file) => MIGRATION_FILE.exec(file))
    .filter((match): match is RegExpExecArray => match !== null);

  it('registers every migration file in timestamp order', () => {
    const expected = files
      .sort((left, right) => left[1].localeCompare(right[1]))
      .map(([, timestamp, name]) => `${name}${timestamp}`);

    expect(DATABASE_MIGRATIONS.map((migration) => migration.name)).toEqual(
      expected,
    );
  });

  it('names each class after its file, as TypeORM records it', () => {
    for (const migration of DATABASE_MIGRATIONS) {
      expect(new migration().name).toBe(migration.name);
    }
  });
});

describe('initial schema', () => {
  const up = INITIAL_SCHEMA_PARTS.flatMap((part) => part.up);
  const down = INITIAL_SCHEMA_PARTS.flatMap((part) => part.down);
  const created = (pattern: RegExp, statements: readonly string[]) =>
    statements
      .map((statement) => pattern.exec(statement)?.[1])
      .filter((name): name is string => name !== undefined)
      .sort();

  it('drops every table, enum type and extension it creates', () => {
    expect(created(/^DROP TABLE "([^"]+)"/, down)).toEqual(
      created(/^CREATE TABLE "([^"]+)"/, up),
    );
    expect(created(/^DROP TYPE "([^"]+)"/, down)).toEqual(
      created(/^CREATE TYPE "([^"]+)"/, up),
    );
    expect(created(/^DROP EXTENSION IF EXISTS (\w+)/, down)).toEqual(
      created(/^CREATE EXTENSION IF NOT EXISTS (\w+)/, up),
    );
  });

  it('creates the extensions first and drops them last', () => {
    expect(INITIAL_SCHEMA_PARTS[0].name).toBe('extensions');
    expect(up.slice(0, 3)).toEqual([
      'CREATE EXTENSION IF NOT EXISTS postgis',
      'CREATE EXTENSION IF NOT EXISTS vector',
      'CREATE EXTENSION IF NOT EXISTS pg_trgm',
    ]);
  });

  it('builds the HNSW index with cosine distance and fixed parameters', () => {
    const hnsw = up.find((statement) => statement.includes('USING hnsw'));

    expect(hnsw).toMatch(
      /"rag_experiences_embedding_hnsw_idx"\s+ON "rag_experiences" USING hnsw \("embedding" vector_cosine_ops\) WITH \(m = 16, ef_construction = 64\)/,
    );
  });

  it('only references tables created by the same or an earlier part', () => {
    const seen = new Set<string>();
    for (const statement of up) {
      for (const [, table] of statement.matchAll(/REFERENCES "([^"]+)"/g)) {
        const own = /^CREATE TABLE "([^"]+)"/.exec(statement)?.[1];
        expect({
          statement: own,
          table,
          known: seen.has(table) || table === own,
        }).toEqual({
          statement: own,
          table,
          known: true,
        });
      }
      const name = /^CREATE TABLE "([^"]+)"/.exec(statement)?.[1];
      if (name) {
        seen.add(name);
      }
    }
  });
});
