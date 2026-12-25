# ADR 0002: pgvector instead of an external vector database

Status: accepted

## Context

Local RAG retrieves verified past decisions by embedding similarity. The
corpus is small (hundreds to tens of thousands of rows), every row is tied to
relational data (its run, raw message, source, quality, dataset split,
version stamps, retraction), and retrieval must filter on all of it.
Promotion to VERIFIED and corpus revisions must be transactional with those
rows.

## Decision

Store embeddings in PostgreSQL with pgvector: a 384-dimension `vector`
column on `rag_experiences` with an HNSW cosine index (`m = 16`,
`ef_construction = 64`), next to a `pg_trgm` GIN index on the canonical text
for hybrid retrieval. Retrieval is one SQL query that applies the quality,
split, retraction, version and embedding-provider filters and the
one-row-per-message rule before ranking.

## Consequences

- One database, one backup, one transaction boundary: promotion, retraction
  and the corpus revision change together or not at all.
- Filters are plain SQL and tested in `*.pg.integration.spec.ts` against the
  real index (including the query plan of the lexical branch).
- The vector dimension is fixed by the column; another embedding size needs
  a migration. Rows record provider, model and dimensions, so vectors from
  different models never meet.
- At much larger corpora or query rates, index build time and memory become
  PostgreSQL concerns; a dedicated vector store would then be an option, with
  the filters moving into its metadata.
