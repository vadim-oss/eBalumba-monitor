import type { ExperienceAuditRow } from './corpus-revalidation';
import { readDbIdentity, type DbIdentity } from './db-identity';

/** The minimal SQL surface the audit needs (a `pg` Client fits). */
export interface AuditSqlClient {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

const SCHEMA_PATTERN = /^[a-z_][a-z0-9_]*$/;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';

function schemaPrefix(schema?: string): string {
  if (schema !== undefined && !SCHEMA_PATTERN.test(schema)) {
    throw new Error('Invalid schema name for the corpus audit');
  }
  return schema ? `"${schema}".` : '';
}

/**
 * The experience state an audit judges: one shared SELECT, so every audit
 * judges the same columns. The embedding vector is never read; only whether
 * it is present.
 */
function experienceAuditSelect(prefix: string): string {
  return `SELECT e.id::text AS id,
                e.updated_at::text AS updated_at,
                e.quality_status::text AS quality_status,
                e.retracted_at::text AS retracted_at,
                e.resolved_claims, e.claim_skeleton, e.location_placeholders,
                e.message_decision::text AS message_decision,
                e.message_class::text AS message_class,
                e.embedding_provider, e.embedding_model, e.embedding_dimensions,
                e.embedding_version, e.canonicalizer_version,
                e.context_representation_version, e.skeleton_version, e.schema_version,
                e.processing_path::text AS processing_path, e.pipeline_version,
                e.message_understanding_run_id::text AS run_id,
                e.raw_message_id::text AS raw_message_id,
                e.source_id::text AS source_id,
                e.original_source_id, e.original_external_message_id,
                e.dataset_created_at::text AS dataset_created_at,
                e.dataset_version, e.source_dump_hash, e.dataset_row_id,
                e.dataset_split, e.source_namespace, e.source_emoji_signature,
                (e.embedding IS NOT NULL) AS embedding_present,
                (r.id IS NOT NULL) AS run_present,
                (r.id IS NOT NULL AND r.superseded_at IS NULL) AS run_current,
                (m.id IS NOT NULL) AS raw_present,
                m.processing_status::text AS raw_status
         FROM ${prefix}rag_experiences e
         LEFT JOIN ${prefix}message_understanding_runs r
           ON r.id = e.message_understanding_run_id
         LEFT JOIN ${prefix}raw_messages m ON m.id = e.raw_message_id`;
}

/**
 * Reads the active VERIFIED corpus inside one REPEATABLE READ READ ONLY
 * transaction, so every batch and the corpus revision come from one snapshot.
 * It issues only BEGIN, SHOW, SELECT and ROLLBACK.
 */
export class CorpusAuditReader {
  private readonly prefix: string;
  private open = false;

  constructor(
    private readonly client: AuditSqlClient,
    private readonly options: { schema?: string } = {},
  ) {
    this.prefix = schemaPrefix(options.schema);
  }

  async begin(): Promise<void> {
    await this.client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    this.open = true;
    const { rows } = await this.client.query<{ transaction_read_only: string }>(
      'SHOW transaction_read_only',
    );
    if (rows[0]?.transaction_read_only !== 'on') {
      throw new Error('Corpus audit refused: the transaction is not read-only');
    }
  }

  async end(): Promise<void> {
    if (this.open) {
      this.open = false;
      await this.client.query('ROLLBACK');
    }
  }

  identity(config: { host: string; port: number }): Promise<DbIdentity> {
    return readDbIdentity(this.client, {
      schema: this.options.schema,
      configHost: config.host,
      configPort: config.port,
    });
  }

  async corpusRevision(): Promise<number | null> {
    const { rows } = await this.client.query<{ revision: number }>(
      `SELECT revision FROM ${this.prefix}rag_corpus_state ORDER BY id LIMIT 1`,
    );
    return rows[0]?.revision ?? null;
  }

  /** Active VERIFIED experiences in id order, `batchSize` at a time. */
  async *activeVerified(
    batchSize: number,
  ): AsyncGenerator<ExperienceAuditRow[]> {
    let after = FIRST_ID;
    for (;;) {
      const { rows } = await this.client.query<Record<string, unknown>>(
        `${experienceAuditSelect(this.prefix)}
         WHERE e.quality_status = 'VERIFIED'
           AND e.retracted_at IS NULL
           AND e.id > $1::uuid
         ORDER BY e.id
         LIMIT $2`,
        [after, batchSize],
      );
      if (rows.length === 0) {
        return;
      }
      yield rows.map(toAuditRow);
      after = String(rows[rows.length - 1]?.id);
      if (rows.length < batchSize) {
        return;
      }
    }
  }
}

function toAuditRow(row: Record<string, unknown>): ExperienceAuditRow {
  // Text columns and ::text casts; anything else would be a schema drift.
  const text = (value: unknown): string | null =>
    value == null
      ? null
      : typeof value === 'string'
        ? value
        : JSON.stringify(value);
  return {
    id: String(row.id),
    updatedAt: String(row.updated_at),
    qualityStatus: String(row.quality_status),
    retractedAt: text(row.retracted_at),
    resolvedClaims: row.resolved_claims,
    claimSkeleton: row.claim_skeleton,
    locationPlaceholders: row.location_placeholders,
    messageDecision: text(row.message_decision),
    messageClass: text(row.message_class),
    versions: {
      embeddingModel: row.embedding_model,
      embeddingDimensions: row.embedding_dimensions,
      embeddingVersion: row.embedding_version,
      canonicalizerVersion: row.canonicalizer_version,
      contextRepresentationVersion: row.context_representation_version,
      skeletonVersion: row.skeleton_version,
      schemaVersion: row.schema_version,
    },
    embeddingProvider: text(row.embedding_provider),
    processingPath: text(row.processing_path),
    pipelineVersion: text(row.pipeline_version),
    runId: text(row.run_id),
    rawMessageId: text(row.raw_message_id),
    sourceId: text(row.source_id),
    originalSourceId: text(row.original_source_id),
    originalExternalMessageId: text(row.original_external_message_id),
    datasetCreatedAt: text(row.dataset_created_at),
    datasetVersion: text(row.dataset_version),
    sourceDumpHash: text(row.source_dump_hash),
    datasetRowId: text(row.dataset_row_id),
    datasetSplit: text(row.dataset_split),
    sourceNamespace: text(row.source_namespace),
    sourceEmojiSignature: text(row.source_emoji_signature),

    embeddingPresent: row.embedding_present === true,
    runPresent: row.run_present === true,
    runCurrent: row.run_current === true,
    rawPresent: row.raw_present === true,
    rawStatus: text(row.raw_status),
  };
}
