import type { SchemaPart } from './schema-part';

/**
 * Database-wide extensions: PostGIS (geography support), pgvector (embedding
 * column and HNSW index) and pg_trgm (trigram similarity over RAG canonical
 * text). `IF NOT EXISTS` because the Postgres image may have created them at
 * initdb; reverting the initial migration removes them.
 */
export const EXTENSIONS_SCHEMA: SchemaPart = {
  name: 'extensions',
  up: [
    'CREATE EXTENSION IF NOT EXISTS postgis',
    'CREATE EXTENSION IF NOT EXISTS vector',
    'CREATE EXTENSION IF NOT EXISTS pg_trgm',
  ],
  down: [
    'DROP EXTENSION IF EXISTS pg_trgm',
    'DROP EXTENSION IF EXISTS vector',
    'DROP EXTENSION IF EXISTS postgis',
  ],
};
