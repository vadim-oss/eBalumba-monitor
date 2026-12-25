import { ProcessingStatus, RagQualityStatus } from '../common/enums';
import {
  currentRagCompatibility,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_COMPATIBLE_SCHEMA_VERSIONS,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_DATASET_SPLIT_GOLDEN,
} from './rag.constants';
import {
  hybridSearchQuery,
  RAG_VECTOR_CANDIDATE_FACTOR,
  RAG_VECTOR_CANDIDATE_LIMIT_MAX,
  vectorCandidateLimit,
  vectorSearchQuery,
} from './rag-experience.search-query';

const TABLES = {
  experiences: '"it".rag_experiences',
  runs: '"it".message_understanding_runs',
  rawMessages: '"it".raw_messages',
};
const VERSIONS = currentRagCompatibility({
  embeddingModel: DEFAULT_EMBEDDING_MODEL,
  embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
});

/** Value bound to the positional parameter that `fragment` uses. */
function valueOf(query: { text: string; values: unknown[] }, fragment: RegExp) {
  const match = query.text.match(fragment);
  if (!match?.[1]) {
    throw new Error(`fragment ${fragment} not found`);
  }
  return query.values[Number(match[1]) - 1];
}

describe('vectorSearchQuery', () => {
  const query = vectorSearchQuery(TABLES, {
    embedding: '[1,0]',
    topK: 7,
    versions: VERSIONS,
    embeddingProvider: 'local-transformers',
    excludeExperienceId: 'exp-1',
    sourceEmojiScopeRequired: true,
    sourceNamespace: 'ns',
    sourceEmojiSignature: 'sig',
  });

  it('runs the k-NN step on the experiences table so the HNSW index orders it', () => {
    expect(query.text).toMatch(/^WITH vector_candidates AS MATERIALIZED \(/);
    const knn = query.text.match(
      /SELECT e\.id, e\.embedding <=> \$(\d+)::vector AS distance\s+FROM "it"\.rag_experiences e\s+WHERE [\s\S]*?ORDER BY e\.embedding <=> \$(\d+)::vector\s+LIMIT \$(\d+)\s*\)/,
    );
    expect(knn?.[1]).toBeDefined();
    expect(knn?.[2]).toBe(knn?.[1]);
    expect(query.values[Number(knn?.[1]) - 1]).toBe('[1,0]');
    expect(query.values[Number(knn?.[3]) - 1]).toBe(
      7 * RAG_VECTOR_CANDIDATE_FACTOR,
    );
    expect(query.values.filter((value) => value === '[1,0]')).toHaveLength(1);
    expect(query.text).not.toContain('DISTINCT ON');
    expect(query.text).not.toMatch(/(?<!:):[A-Za-z_]/);
  });

  it('keeps the k-NN candidates that are the retained row of their message, nearest first', () => {
    expect(query.text).toMatch(
      /1 - c\.distance AS score,\s+c\.distance AS distance\s+FROM vector_candidates c\s+INNER JOIN "it"\.rag_experiences v ON v\.id = c\.id\s+WHERE NOT EXISTS \(/,
    );
    expect(query.text).toMatch(/ORDER BY c\.distance, v\.id\s+LIMIT \$\d+$/);
    expect(valueOf(query, /LIMIT \$(\d+)$/)).toBe(7);
  });

  it('checks the run and the raw message of a row', () => {
    expect(query.text).toContain(
      'SELECT 1 FROM "it".message_understanding_runs r',
    );
    expect(query.text).toContain('r.superseded_at IS NULL');
    expect(query.text).toContain('SELECT 1 FROM "it".raw_messages m');
  });

  it('binds every retrieval filter to its value', () => {
    expect(valueOf(query, /e\.quality_status = \$(\d+)/)).toBe(
      RagQualityStatus.VERIFIED,
    );
    expect(valueOf(query, /e\.embedding_provider = \$(\d+)/)).toBe(
      'local-transformers',
    );
    expect(valueOf(query, /e\.embedding_model = \$(\d+)/)).toBe(
      VERSIONS.embeddingModel,
    );
    expect(valueOf(query, /e\.embedding_dimensions = \$(\d+)/)).toBe(
      VERSIONS.embeddingDimensions,
    );
    expect(valueOf(query, /e\.embedding_version = \$(\d+)/)).toBe(
      VERSIONS.embeddingVersion,
    );
    expect(valueOf(query, /e\.canonicalizer_version = \$(\d+)/)).toBe(
      VERSIONS.canonicalizerVersion,
    );
    expect(valueOf(query, /e\.context_representation_version = \$(\d+)/)).toBe(
      RAG_CONTEXT_REPRESENTATION_VERSION,
    );
    expect(valueOf(query, /e\.skeleton_version = \$(\d+)/)).toBe(
      VERSIONS.skeletonVersion,
    );
    expect(
      valueOf(query, /e\.schema_version = ANY\(\$(\d+)::text\[\]\)/),
    ).toEqual([...RAG_COMPATIBLE_SCHEMA_VERSIONS]);
    expect(valueOf(query, /e\.dataset_split <> \$(\d+)/)).toBe(
      RAG_DATASET_SPLIT_GOLDEN,
    );
    expect(valueOf(query, /\(\$(\d+)::uuid IS NULL OR e\.id <>/)).toBe('exp-1');
    expect(
      valueOf(
        query,
        /\(\$(\d+)::uuid IS NULL OR e\.message_understanding_run_id/,
      ),
    ).toBeNull();
    expect(valueOf(query, /\$(\d+)::boolean IS NOT TRUE/)).toBe(true);
    expect(valueOf(query, /e\.source_namespace = \$(\d+)/)).toBe('ns');
    expect(valueOf(query, /e\.source_emoji_signature = \$(\d+)/)).toBe('sig');
    expect(valueOf(query, /m\.processing_status <> \$(\d+)/)).toBe(
      ProcessingStatus.SKIPPED,
    );
    expect(query.values).toHaveLength(19);
  });

  it('keeps one row per source message, the newest first', () => {
    expect(query.text).toContain(
      "THEN 'o:' || n.original_source_id || chr(31) || n.original_external_message_id",
    );
    expect(query.text).toContain(
      "THEN 'o:' || v.original_source_id || chr(31) || v.original_external_message_id",
    );
    // A sibling row wins under dataset_created_at DESC NULLS LAST,
    // updated_at DESC, id DESC.
    expect(query.text).toContain(
      '(n.dataset_created_at IS NOT NULL AND v.dataset_created_at IS NULL)',
    );
    expect(query.text).toContain(
      'OR n.dataset_created_at > v.dataset_created_at',
    );
    expect(query.text).toMatch(
      /n\.dataset_created_at IS NOT DISTINCT FROM v\.dataset_created_at\s+AND \(n\.updated_at, n\.id\) > \(v\.updated_at, v\.id\)/,
    );
    // The sibling must itself be retrievable.
    expect(query.text).toMatch(/AND n\.quality_status = \$\d+/);
  });

  it('caps the k-NN over-fetch', () => {
    expect(vectorCandidateLimit(5)).toBe(5 * RAG_VECTOR_CANDIDATE_FACTOR);
    expect(vectorCandidateLimit(10_000)).toBe(RAG_VECTOR_CANDIDATE_LIMIT_MAX);
  });

  it('turns the source emoji scope off by default', () => {
    const unscoped = vectorSearchQuery(TABLES, {
      embedding: '[1,0]',
      topK: 3,
      versions: VERSIONS,
      embeddingProvider: 'local-transformers',
    });
    expect(valueOf(unscoped, /\$(\d+)::boolean IS NOT TRUE/)).toBe(false);
    expect(valueOf(unscoped, /e\.source_namespace = \$(\d+)/)).toBeNull();
  });
});

describe('hybridSearchQuery', () => {
  const query = hybridSearchQuery(TABLES, {
    embedding: '[1,0]',
    queryText: 'tornado spotted near COMMUNITY_1_1',
    topK: 20,
    versions: VERSIONS,
    embeddingProvider: 'local-transformers',
  });

  it('ranks the vector branch from the k-NN candidates and the lexical branch from the trigram matches', () => {
    expect(query.text).toMatch(/^WITH vector_candidates AS MATERIALIZED \(/);
    expect(query.text).toMatch(
      /vector_ranked AS \(\s*SELECT c\.id,\s+row_number\(\) OVER \(ORDER BY c\.distance, c\.id\) AS rank\s+FROM vector_candidates c/,
    );
    expect(query.text).toMatch(
      /lexical_ranked AS \(\s*SELECT lm\.id, lm\.trigram_similarity,\s+row_number\(\) OVER \(ORDER BY lm\.trigram_similarity DESC, lm\.id\) AS rank\s+FROM lexical_matches lm\s+INNER JOIN "it"\.rag_experiences v ON v\.id = lm\.id\s+WHERE v\.quality_status = \$\d+/,
    );
    expect(query.text).toMatch(
      /SELECT id FROM vector_ranked\s+UNION\s+SELECT id FROM lexical_ranked/,
    );
    expect(query.text).not.toContain('DISTINCT ON');
    expect(query.text).not.toMatch(/(?<!:):[A-Za-z_]/);
  });

  it('matches the canonical text with the index-friendly % operator', () => {
    expect(query.text).toContain('lexical_matches AS MATERIALIZED (');
    const match = query.text.match(
      /FROM "it"\.rag_experiences e\s+WHERE e\.canonical_text % \$(\d+)/,
    );
    expect(match?.[1]).toBeDefined();
    expect(query.values[Number(match?.[1]) - 1]).toBe(
      'tornado spotted near COMMUNITY_1_1',
    );
    expect(query.text).toMatch(
      /similarity\(e\.canonical_text, \$(\d+)\) AS trigram_similarity/,
    );
  });

  it('keeps the cosine similarity as the score and binds each value once', () => {
    expect(query.text).toMatch(
      /1 - \(v\.embedding <=> \$\d+::vector\) AS score/,
    );
    expect(query.values.filter((value) => value === '[1,0]')).toHaveLength(1);
    expect(query.values.filter((value) => value === 20)).toHaveLength(1);
    // The k-NN over-fetch and the two top-k limits.
    expect(query.text.match(/LIMIT \$\d+/g)).toHaveLength(3);
    expect(query.values).toContain(20 * RAG_VECTOR_CANDIDATE_FACTOR);
    expect(valueOf(query, /e\.embedding_provider = \$(\d+)/)).toBe(
      'local-transformers',
    );
    expect(valueOf(query, /e\.dataset_split <> \$(\d+)/)).toBe(
      RAG_DATASET_SPLIT_GOLDEN,
    );
    expect(query.values).toHaveLength(20);
  });
});
