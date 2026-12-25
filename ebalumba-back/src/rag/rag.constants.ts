import type { EmbeddingProviderKind } from '../common/config/env.schema';

export const DEFAULT_EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
/** OpenAI model whose output can be shortened to the corpus dimensions. */
export const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
/** Model used when `AI_EMBEDDING_MODEL` is empty, per embedding provider. */
export const DEFAULT_EMBEDDING_MODELS: Record<EmbeddingProviderKind, string> = {
  local: DEFAULT_EMBEDDING_MODEL,
  openai: DEFAULT_OPENAI_EMBEDDING_MODEL,
};
/**
 * Provider name stamped on every stored vector (`embedding_provider`) and
 * required by retrieval, so vectors of different providers never mix.
 */
export const EMBEDDING_PROVIDER_NAMES: Record<EmbeddingProviderKind, string> = {
  local: 'local-transformers',
  openai: 'openai',
};
/** Fixed by the pgvector column; the OpenAI provider requests this size. */
export const DEFAULT_EMBEDDING_DIMENSIONS = 384;
export const DEFAULT_EMBEDDING_CACHE_DIR = '.cache/embeddings';
export const DEFAULT_RAG_TOP_K = 5;
export const DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD = 0.95;
export const DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD = 0.98;
export const DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS = 3;
export const DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS = 3;
export const DEFAULT_RAG_MIN_SKELETON_AGREEMENT = 1;
export const DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT = 1;
/** Shadow/eval report logic; stamped on every report so results of different evaluators are never compared. */
export const RAG_EVALUATOR_VERSION = '6';
export const RAG_CONFLICTING_SKELETON_MARGIN = 0.02;
/** Candidate window = topK × factor, capped, so Top-K valid neighbours survive integrity filtering. */
export const RAG_INTEGRITY_OVERFETCH_FACTOR = 4;
export const RAG_INTEGRITY_MAX_CANDIDATES = 50;

/** HNSW cosine index over `rag_experiences.embedding` (created by the initial migration). */
export const RAG_EXPERIENCES_HNSW_INDEX = 'rag_experiences_embedding_hnsw_idx';
/** Trigram GIN index over `rag_experiences.canonical_text` for lexical similarity. */
export const RAG_EXPERIENCES_TRIGRAM_INDEX =
  'rag_experiences_canonical_text_trgm_idx';
/**
 * How Local RAG retrieves its candidate neighbours. `vector` is pgvector
 * cosine top-k; `hybrid` fuses the cosine ranking with a `pg_trgm` ranking of
 * the canonical text by reciprocal rank fusion. Every mode returns the same
 * verified-row scope and every hit carries its cosine similarity as `score`,
 * so the gate thresholds mean the same in both modes; the mode only decides
 * which rows fill the candidate window and in which order.
 */
export const RAG_RETRIEVAL_MODES = ['vector', 'hybrid'] as const;
export type RagRetrievalMode = (typeof RAG_RETRIEVAL_MODES)[number];
export const DEFAULT_RAG_RETRIEVAL_MODE: RagRetrievalMode = 'vector';
/**
 * Minimum `pg_trgm` similarity of a canonical text to enter the lexical
 * ranking of hybrid retrieval. Set as `pg_trgm.similarity_threshold` for the
 * query so the `%` operator (and with it the trigram GIN index) applies it.
 */
export const RAG_LEXICAL_SIMILARITY_THRESHOLD = 0.3;
export const RAG_DATASET_SPLIT_GOLDEN = 'GOLDEN_HOLDOUT';
export const RAG_DATASET_SPLIT_CORPUS = 'VERIFIED_CORPUS';

/*
 * Version stamps stored on every experience. Retrieval and promotion accept
 * only rows whose stamps match the running code (see
 * `ragVersionCompatibility`), so a change to any of these representations
 * can never mix old and new vectors in one neighbourhood.
 */
/** Canonical text: placeholder substitution and normalisation of the embedded text. */
export const RAG_CANONICALIZER_VERSION = '7';
/** How reply-context ancestors are folded into the embedded text. */
export const RAG_CONTEXT_REPRESENTATION_VERSION = '4';
/** Shape of the claim skeleton that neighbours must agree on. */
export const RAG_SKELETON_VERSION = '3';
/** Placeholder grammar of the location mapping (hierarchical `STATE_g`, `COMMUNITY_g_k`, ...). */
export const RAG_SCHEMA_VERSION = '3';
/** Schema versions retrieval accepts: only the hierarchical placeholder grammar. */
export const RAG_COMPATIBLE_SCHEMA_VERSIONS = [RAG_SCHEMA_VERSION] as const;
/** Embedding input convention (e5 `passage:` for stored rows, `query:` for lookups). */
export const RAG_EMBEDDING_VERSION = 'e5-passage-query-v1';

export const DEFAULT_RAG_WORKER_INTERVAL_SEC = 5;
export const DEFAULT_RAG_WORKER_BATCH_SIZE = 20;
export const DEFAULT_RAG_WORKER_CONCURRENCY = 2;

export interface RagCompatibilityFilter {
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingVersion: string;
  canonicalizerVersion: string;
  skeletonVersion: string;
  schemaVersion: string;
}

export function currentRagCompatibility(input: {
  embeddingModel: string;
  embeddingDimensions: number;
}): RagCompatibilityFilter {
  return {
    embeddingModel: input.embeddingModel,
    embeddingDimensions: input.embeddingDimensions,
    embeddingVersion: RAG_EMBEDDING_VERSION,
    canonicalizerVersion: RAG_CANONICALIZER_VERSION,
    skeletonVersion: RAG_SKELETON_VERSION,
    schemaVersion: RAG_SCHEMA_VERSION,
  };
}

export const RAG_VERSION_METADATA_FIELDS = [
  'embeddingModel',
  'embeddingDimensions',
  'embeddingVersion',
  'canonicalizerVersion',
  'contextRepresentationVersion',
  'skeletonVersion',
  'schemaVersion',
] as const;

export type RagVersionField = (typeof RAG_VERSION_METADATA_FIELDS)[number];

/** Version metadata of a stored experience (`RagExperience` field names). */
export type RagVersionMetadata = Partial<Record<RagVersionField, unknown>>;

/**
 * In-memory form of the version predicate of
 * `RagExperienceQueryRepository.searchVerifiedExperience`: the same constants
 * and the same rules (exact match, any compatible schema version).
 */
export function ragVersionCompatibility(
  metadata: RagVersionMetadata,
  expected: RagCompatibilityFilter,
): { missing: RagVersionField[]; mismatched: RagVersionField[] } {
  const accepts: Record<RagVersionField, (value: unknown) => boolean> = {
    embeddingModel: (value) => value === expected.embeddingModel,
    embeddingDimensions: (value) =>
      Number(value) === expected.embeddingDimensions,
    embeddingVersion: (value) => value === expected.embeddingVersion,
    canonicalizerVersion: (value) => value === expected.canonicalizerVersion,
    contextRepresentationVersion: (value) =>
      value === RAG_CONTEXT_REPRESENTATION_VERSION,
    skeletonVersion: (value) => value === expected.skeletonVersion,
    schemaVersion: (value) =>
      (RAG_COMPATIBLE_SCHEMA_VERSIONS as readonly unknown[]).includes(value),
  };
  const missing: RagVersionField[] = [];
  const mismatched: RagVersionField[] = [];
  for (const field of RAG_VERSION_METADATA_FIELDS) {
    const value = metadata[field];
    if (value == null || value === '') {
      missing.push(field);
    } else if (!accepts[field](value)) {
      mismatched.push(field);
    }
  }
  return { missing, mismatched };
}
