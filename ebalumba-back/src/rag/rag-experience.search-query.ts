import {
  SqlQueryBuilder,
  type CompiledSql,
  type SqlParams,
} from '../database/sql/named-sql';
import { ProcessingStatus, RagQualityStatus } from '../common/enums';
import {
  RAG_COMPATIBLE_SCHEMA_VERSIONS,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_DATASET_SPLIT_GOLDEN,
  type RagCompatibilityFilter,
} from './rag.constants';

/** Schema-qualified names of the tables the search reads. */
export interface RagSearchTables {
  experiences: string;
  runs: string;
  rawMessages: string;
}

export interface VerifiedSearchFilters {
  versions: RagCompatibilityFilter;
  /** Stored `embedding_provider` a row must carry; providers never mix. */
  embeddingProvider: string;
  excludeExperienceId?: string;
  excludeMessageUnderstandingRunId?: string;
  sourceEmojiScopeRequired?: boolean;
  sourceNamespace?: string | null;
  sourceEmojiSignature?: string | null;
}

export interface VectorSearchInput extends VerifiedSearchFilters {
  /** pgvector literal of the query embedding. */
  embedding: string;
  topK: number;
}

/**
 * Rows fetched from the HNSW index per requested hit. The index answers the
 * k-NN ordering over the filtered table; rows that are not the retained row
 * of their message are dropped afterwards, so the search over-fetches.
 */
export const RAG_VECTOR_CANDIDATE_FACTOR = 4;

/** Upper bound of the over-fetch (pgvector caps `hnsw.ef_search` at 1000). */
export const RAG_VECTOR_CANDIDATE_LIMIT_MAX = 1000;

/** Rows the k-NN step fetches for `topK` hits; also the `hnsw.ef_search` to use. */
export function vectorCandidateLimit(topK: number): number {
  return Math.min(
    RAG_VECTOR_CANDIDATE_LIMIT_MAX,
    Math.max(1, topK) * RAG_VECTOR_CANDIDATE_FACTOR,
  );
}

/**
 * A retrievable row, read from `alias`: VERIFIED, not retracted, from a
 * current run of a message that was not skipped, embedded by the configured
 * provider and model with the current representation versions, never a
 * golden holdout row, and inside the source emoji scope when the caller
 * requires it.
 */
function retrievableRow(tables: RagSearchTables, alias: string): string {
  const x = alias;
  return `${x}.quality_status = :verified
    AND ${x}.retracted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM ${tables.runs} r
      WHERE r.id = ${x}.message_understanding_run_id
        AND r.superseded_at IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM ${tables.rawMessages} m
      WHERE m.id = ${x}.raw_message_id
        AND m.processing_status <> :skippedStatus
    )
    AND ${x}.embedding_provider = :embeddingProvider
    AND ${x}.embedding_model = :embeddingModel
    AND ${x}.embedding_dimensions = :embeddingDimensions
    AND ${x}.embedding_version = :embeddingVersion
    AND ${x}.canonicalizer_version = :canonicalizerVersion
    AND ${x}.context_representation_version = :contextRepresentationVersion
    AND ${x}.skeleton_version = :skeletonVersion
    AND ${x}.schema_version = ANY(:compatibleSchemaVersions::text[])
    AND (${x}.dataset_split IS NULL OR ${x}.dataset_split <> :goldenSplit)
    AND (:excludeExperienceId::uuid IS NULL OR ${x}.id <> :excludeExperienceId::uuid)
    AND (:excludeRunId::uuid IS NULL OR ${x}.message_understanding_run_id <> :excludeRunId::uuid)
    AND (
      :emojiScopeRequired::boolean IS NOT TRUE
      OR (
        ${x}.source_namespace = :sourceNamespace
        AND ${x}.source_emoji_signature = :sourceEmojiSignature
      )
    )`;
}

/**
 * Identity of the source message of the row `alias`: a re-imported or
 * reprocessed message keeps its identity (dataset rows by original source
 * id + external id, live rows by raw message).
 */
function messageIdentity(alias: string): string {
  return `CASE
      WHEN ${alias}.original_source_id IS NOT NULL
       AND ${alias}.original_external_message_id IS NOT NULL
      THEN 'o:' || ${alias}.original_source_id || chr(31) || ${alias}.original_external_message_id
      ELSE 'r:' || ${alias}.raw_message_id::text
    END`;
}

/**
 * One source message counts once: the row `alias` is retained when no other
 * retrievable row of the same message comes first in the order
 * `dataset_created_at DESC NULLS LAST, updated_at DESC, id DESC` (the newest
 * row). The `raw_message_id` / `original_source_id` equality is implied by
 * the identity match and lets the indexes find the sibling rows.
 */
function retainedRow(tables: RagSearchTables, alias: string): string {
  return `NOT EXISTS (
      SELECT 1 FROM ${tables.experiences} n
      WHERE n.id <> ${alias}.id
        AND (
          n.raw_message_id = ${alias}.raw_message_id
          OR n.original_source_id = ${alias}.original_source_id
        )
        AND ${messageIdentity('n')} = ${messageIdentity(alias)}
        AND (
          (n.dataset_created_at IS NOT NULL AND ${alias}.dataset_created_at IS NULL)
          OR n.dataset_created_at > ${alias}.dataset_created_at
          OR (
            n.dataset_created_at IS NOT DISTINCT FROM ${alias}.dataset_created_at
            AND (n.updated_at, n.id) > (${alias}.updated_at, ${alias}.id)
          )
        )
        AND ${retrievableRow(tables, 'n')}
    )`;
}

/**
 * CTE `vector_candidates`: the k-NN step, run directly on the experiences
 * table so the HNSW index answers `ORDER BY embedding <=> :embedding` under
 * `LIMIT`; every retrievable row may be a candidate, retention per message
 * is checked afterwards. Materialized so the index scan stays one unit.
 */
function vectorCandidatesCte(tables: RagSearchTables): string {
  return `SELECT e.id, e.embedding <=> :embedding::vector AS distance
  FROM ${tables.experiences} e
  WHERE ${retrievableRow(tables, 'e')}
  ORDER BY e.embedding <=> :embedding::vector
  LIMIT :candidateLimit`;
}

/** Values of the named parameters of the retrievable-row filter. */
function retrievableRowParams(filters: VerifiedSearchFilters): SqlParams {
  return {
    verified: RagQualityStatus.VERIFIED,
    skippedStatus: ProcessingStatus.SKIPPED,
    embeddingProvider: filters.embeddingProvider,
    embeddingModel: filters.versions.embeddingModel,
    embeddingDimensions: filters.versions.embeddingDimensions,
    embeddingVersion: filters.versions.embeddingVersion,
    canonicalizerVersion: filters.versions.canonicalizerVersion,
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    skeletonVersion: filters.versions.skeletonVersion,
    compatibleSchemaVersions: [...RAG_COMPATIBLE_SCHEMA_VERSIONS],
    goldenSplit: RAG_DATASET_SPLIT_GOLDEN,
    excludeExperienceId: filters.excludeExperienceId ?? null,
    excludeRunId: filters.excludeMessageUnderstandingRunId ?? null,
    emojiScopeRequired: filters.sourceEmojiScopeRequired === true,
    sourceNamespace: filters.sourceNamespace ?? null,
    sourceEmojiSignature: filters.sourceEmojiSignature ?? null,
  };
}

/** Columns of a `VerifiedExperienceHit` row, read from the alias `v`. */
export const VERIFIED_HIT_COLUMNS = `
  v.id AS "experienceId",
  v.claim_skeleton AS "claimSkeleton",
  v.location_placeholders AS "locationPlaceholders",
  v.resolved_claims AS "resolvedClaims",
  v.processing_path AS "processingPath",
  v.message_understanding_run_id AS "messageUnderstandingRunId",
  v.raw_message_id AS "rawMessageId",
  v.source_id AS "storageSourceId",
  v.original_source_id AS "originalSourceId",
  v.original_external_message_id AS "originalExternalMessageId",
  v.quality_status AS "qualityStatus",
  v.message_decision AS "messageDecision",
  v.message_class AS "messageClass",
  v.source_namespace AS "sourceNamespace",
  v.source_emoji_tokens AS "sourceEmojiTokens",
  v.source_emoji_signature AS "sourceEmojiSignature",
  v.embedding_model AS "embeddingModel",
  v.embedding_dimensions AS "embeddingDimensions",
  v.embedding_version AS "embeddingVersion",
  v.canonicalizer_version AS "canonicalizerVersion",
  v.context_representation_version AS "contextRepresentationVersion",
  v.skeleton_version AS "skeletonVersion",
  v.schema_version AS "schemaVersion"`;

/**
 * Cosine top-k over the retained retrievable rows; score = 1 - cosine
 * distance. The k-NN candidates come from the HNSW index (over-fetched by
 * `RAG_VECTOR_CANDIDATE_FACTOR`), then each candidate that is not the
 * retained row of its message is dropped.
 */
export function vectorSearchQuery(
  tables: RagSearchTables,
  input: VectorSearchInput,
): CompiledSql {
  return new SqlQueryBuilder()
    .with('vector_candidates', vectorCandidatesCte(tables), {
      materialized: true,
    })
    .build(
      `SELECT ${VERIFIED_HIT_COLUMNS},
  1 - c.distance AS score,
  c.distance AS distance
FROM vector_candidates c
INNER JOIN ${tables.experiences} v ON v.id = c.id
WHERE ${retainedRow(tables, 'v')}
ORDER BY c.distance, v.id
LIMIT :topK`,
      {
        ...retrievableRowParams(input),
        embedding: input.embedding,
        candidateLimit: vectorCandidateLimit(input.topK),
        topK: input.topK,
      },
    );
}

export interface HybridSearchInput extends VectorSearchInput {
  /**
   * Canonical (placeholder) text of the current message, the same text the
   * stored `canonical_text` holds and the current segment of the embedded
   * context representation.
   */
  queryText: string;
}

/**
 * Both rankings of hybrid retrieval over the retained retrievable rows: the
 * cosine top-k (`vectorRank`, from the same HNSW k-NN step as
 * `vectorSearchQuery`) and the `pg_trgm` top-k of the canonical text
 * (`lexicalRank`), each 1-based with the row id as tie-break, null where the
 * row is outside that ranking. The lexical match is a materialized CTE over
 * the experiences table with the `%` operator, so the trigram GIN index
 * answers it under the session's `pg_trgm.similarity_threshold` (inlined, the
 * planner would re-check `%` per row instead). `score` is always the cosine
 * similarity, also for lexical-only rows. The rows come unordered:
 * reciprocal rank fusion orders them outside SQL.
 */
export function hybridSearchQuery(
  tables: RagSearchTables,
  input: HybridSearchInput,
): CompiledSql {
  return new SqlQueryBuilder()
    .with('vector_candidates', vectorCandidatesCte(tables), {
      materialized: true,
    })
    .with(
      'vector_ranked',
      `SELECT c.id,
    row_number() OVER (ORDER BY c.distance, c.id) AS rank
  FROM vector_candidates c
  INNER JOIN ${tables.experiences} v ON v.id = c.id
  WHERE ${retainedRow(tables, 'v')}
  ORDER BY c.distance, c.id
  LIMIT :topK`,
    )
    .with(
      'lexical_matches',
      `SELECT e.id, similarity(e.canonical_text, :queryText) AS trigram_similarity
  FROM ${tables.experiences} e
  WHERE e.canonical_text % :queryText`,
      { materialized: true },
    )
    .with(
      'lexical_ranked',
      `SELECT lm.id, lm.trigram_similarity,
    row_number() OVER (ORDER BY lm.trigram_similarity DESC, lm.id) AS rank
  FROM lexical_matches lm
  INNER JOIN ${tables.experiences} v ON v.id = lm.id
  WHERE ${retrievableRow(tables, 'v')}
    AND ${retainedRow(tables, 'v')}
  ORDER BY lm.trigram_similarity DESC, lm.id
  LIMIT :topK`,
    )
    .build(
      `SELECT ${VERIFIED_HIT_COLUMNS},
  1 - (v.embedding <=> :embedding::vector) AS score,
  vr.rank AS "vectorRank",
  lr.rank AS "lexicalRank",
  lr.trigram_similarity AS "lexicalSimilarity"
FROM (
  SELECT id FROM vector_ranked
  UNION
  SELECT id FROM lexical_ranked
) hit
INNER JOIN ${tables.experiences} v ON v.id = hit.id
LEFT JOIN vector_ranked vr ON vr.id = v.id
LEFT JOIN lexical_ranked lr ON lr.id = v.id`,
      {
        ...retrievableRowParams(input),
        embedding: input.embedding,
        candidateLimit: vectorCandidateLimit(input.topK),
        queryText: input.queryText,
        topK: input.topK,
      },
    );
}
