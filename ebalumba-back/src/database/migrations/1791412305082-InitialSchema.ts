import type { MigrationInterface, QueryRunner } from 'typeorm';
import { CLIENTS_SCHEMA } from './initial-schema/clients.schema';
import { EXTENSIONS_SCHEMA } from './initial-schema/extensions.schema';
import { GEO_SCHEMA } from './initial-schema/geo.schema';
import { INGESTION_SCHEMA } from './initial-schema/ingestion.schema';
import { PROCESSING_SCHEMA } from './initial-schema/processing.schema';
import { RAG_SCHEMA } from './initial-schema/rag.schema';
import { REFERENCE_SCHEMA } from './initial-schema/reference.schema';
import type { SchemaPart } from './initial-schema/schema-part';
import { THREAT_SCHEMA } from './initial-schema/threat.schema';

/** Creation order: every part references only tables of earlier parts. */
export const INITIAL_SCHEMA_PARTS: readonly SchemaPart[] = [
  EXTENSIONS_SCHEMA,
  GEO_SCHEMA,
  INGESTION_SCHEMA,
  CLIENTS_SCHEMA,
  REFERENCE_SCHEMA,
  PROCESSING_SCHEMA,
  RAG_SCHEMA,
  THREAT_SCHEMA,
];

/**
 * The complete schema: extensions, enum types, tables, constraints and
 * indexes, including the HNSW cosine index over RAG embeddings
 * (`m = 16, ef_construction = 64`) and the trigram GIN index over RAG
 * canonical text, which the entities declare with `synchronize: false`.
 * Generated from the entities on an empty database, then grouped by module.
 * `down` reverts it completely.
 */
export class InitialSchema1791412305082 implements MigrationInterface {
  name = 'InitialSchema1791412305082';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const part of INITIAL_SCHEMA_PARTS) {
      for (const statement of part.up) {
        await queryRunner.query(statement);
      }
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const part of [...INITIAL_SCHEMA_PARTS].reverse()) {
      for (const statement of part.down) {
        await queryRunner.query(statement);
      }
    }
  }
}
