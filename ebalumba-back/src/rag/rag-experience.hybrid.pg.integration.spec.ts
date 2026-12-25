/**
 * Hybrid retrieval SQL on real PostgreSQL (pgvector + pg_trgm). Skipped
 * unless POSTGRES_INTEGRATION_TEST=true.
 *
 *   npm run test:pg-integration -- --testPathPatterns=rag-experience.hybrid
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  ProcessingPath,
  ProcessingStatus,
  SourceType,
  UnderstandingRunStatus,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { Source } from '../source/entities/source.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagExperience } from './entities/rag-experience.entity';
import {
  ragExperienceRepositories,
  type RagExperienceRepositories,
} from './testing/rag-experience-repositories.fixture';
import {
  l2Normalize,
  toPgVectorLiteral,
} from '../ai/embeddings/embedding-vector';
import {
  currentRagCompatibility,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_PROVIDER_NAMES,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_DATASET_SPLIT_GOLDEN,
  RAG_EMBEDDING_VERSION,
  RAG_EXPERIENCES_HNSW_INDEX,
  RAG_EXPERIENCES_TRIGRAM_INDEX,
  RAG_LEXICAL_SIMILARITY_THRESHOLD,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from './rag.constants';
import { PROCESSING_PIPELINE_VERSION } from '../processing/pipeline-version';
import {
  hybridSearchQuery,
  vectorSearchQuery,
} from './rag-experience.search-query';
import { qualifiedTable } from '../database/sql/qualified-table';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_rag_hybrid';
const QUERY_TEXT = 'tornado spotted near COMMUNITY_1_1';
const LEXICAL_TWIN = 'tornado spotted near COMMUNITY_1_1';
const UNRELATED = 'power restored downtown';

/** A unit vector at angle `seed` to the query direction `unit(1)`. */
function unit(seed: number): number[] {
  const vector = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  vector[0] = seed;
  vector[1] = 1;
  return l2Normalize(vector);
}

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'hybrid retrieval (pgvector + pg_trgm)',
  () => {
    let dataSource: DataSource;
    let repos: RagExperienceRepositories;
    let source: Source;

    beforeAll(async () => {
      dataSource = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        schema: SCHEMA,
        entities: [Source, RawMessage, MessageUnderstandingRun, RagExperience],
        synchronize: false,
      });
      await dataSource.initialize();
      await assertPgIntegrationExtensions(dataSource);
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
      // synchronize() skips the migration-only indexes; create them as the
      // initial migration does so the plan checks below see them.
      await dataSource.query(
        `CREATE INDEX "${RAG_EXPERIENCES_TRIGRAM_INDEX}" ON "${SCHEMA}".rag_experiences USING gin (canonical_text gin_trgm_ops)`,
      );
      await dataSource.query(
        `CREATE INDEX "${RAG_EXPERIENCES_HNSW_INDEX}" ON "${SCHEMA}".rag_experiences USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)`,
      );
      repos = ragExperienceRepositories(
        dataSource,
        {
          rag: { topK: () => 3 },
          ai: {
            embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
            embeddingProviderName: () => EMBEDDING_PROVIDER_NAMES.local,
          },
        } as AppConfig,
        {} as never,
      );
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    beforeEach(async () => {
      await dataSource.query(
        `TRUNCATE TABLE "${SCHEMA}".rag_experiences, "${SCHEMA}".message_understanding_runs, "${SCHEMA}".raw_messages, "${SCHEMA}".sources RESTART IDENTITY CASCADE`,
      );
      source = await dataSource.getRepository(Source).save(
        dataSource.getRepository(Source).create({
          name: 'it-source',
          type: SourceType.DATASET,
          externalId: `it-${randomUUID()}`,
          enabled: true,
          trustWeight: 0.5,
        }),
      );
    });

    it('returns a lexical-only match the vector top-k misses, with its cosine score', async () => {
      const near = [
        await verified(unit(1), UNRELATED),
        await verified(unit(1.1), UNRELATED),
        await verified(unit(1.2), UNRELATED),
      ];
      const twin = await verified(unit(-3), LEXICAL_TWIN);

      const vector = await repos.query.searchVerifiedExperience({
        embedding: unit(1),
        topK: 3,
      });
      const hybrid = await repos.query.searchHybrid({
        embedding: unit(1),
        queryText: QUERY_TEXT,
        topK: 3,
      });

      expect(vector.map((hit) => hit.experienceId)).toEqual(near);
      expect(vector.map((hit) => hit.experienceId)).not.toContain(twin);
      // RRF: near[0] = 1/61 (vector 1) ties twin = 1/61 (lexical 1) and wins
      // on the vector ranking; near[1] = 1/62 is third; near[2] drops out.
      expect(hybrid.map((hit) => hit.experienceId)).toEqual([
        near[0],
        twin,
        near[1],
      ]);
      const twinHit = hybrid[1];
      expect(twinHit?.hybrid).toMatchObject({
        vectorRank: null,
        lexicalRank: 1,
      });
      expect(twinHit?.hybrid?.lexicalSimilarity).toBeCloseTo(1, 5);
      // The gate sees cosine similarity, not the fused score.
      expect(twinHit?.score).toBeLessThan(0);
      expect(hybrid[0]?.score).toBeCloseTo(vector[0]?.score ?? 0, 6);
    });

    it('applies every filter of the vector search to the lexical branch', async () => {
      const kept = await verified(unit(-3), LEXICAL_TWIN);
      const candidate = await insert(unit(-3), LEXICAL_TWIN);
      const golden = await verified(unit(-3), LEXICAL_TWIN);
      await dataSource.query(
        `UPDATE "${SCHEMA}".rag_experiences SET dataset_split = $2 WHERE id = $1`,
        [golden, RAG_DATASET_SPLIT_GOLDEN],
      );
      const otherProvider = await verified(unit(-3), LEXICAL_TWIN, {
        embeddingProvider: EMBEDDING_PROVIDER_NAMES.openai,
      });
      const staleCanonicalizer = await verified(unit(-3), LEXICAL_TWIN, {
        canonicalizerVersion: 'stale',
      });
      const excluded = await verified(unit(-3), LEXICAL_TWIN);
      const retracted = await verified(unit(-3), LEXICAL_TWIN);
      await dataSource.query(
        `UPDATE "${SCHEMA}".rag_experiences SET retracted_at = now() WHERE id = $1`,
        [retracted],
      );

      const hits = await repos.query.searchHybrid({
        embedding: unit(1),
        queryText: QUERY_TEXT,
        topK: 10,
        excludeExperienceId: excluded,
      });

      expect(hits.map((hit) => hit.experienceId)).toEqual([kept]);
      for (const id of [
        candidate,
        golden,
        otherProvider,
        staleCanonicalizer,
        excluded,
        retracted,
      ]) {
        expect(hits.map((hit) => hit.experienceId)).not.toContain(id);
      }
    });

    it('ranks only the retained row of a message, and only above the trigram threshold', async () => {
      const older = await verified(unit(-3), LEXICAL_TWIN);
      const newer = await verified(unit(-2), UNRELATED);
      await dataSource.query(
        `UPDATE "${SCHEMA}".rag_experiences
            SET original_source_id = $2,
                original_external_message_id = 'message-1',
                dataset_created_at = CASE WHEN id = $3 THEN now() ELSE now() - interval '1 day' END
          WHERE id = ANY($1::uuid[])`,
        [[older, newer], source.id, newer],
      );
      const weak = await verified(unit(-3), 'spotted');

      const hits = await repos.query.searchHybrid({
        embedding: unit(1),
        queryText: QUERY_TEXT,
        topK: 10,
      });

      const ids = hits.map((hit) => hit.experienceId);
      expect(ids).toContain(newer);
      expect(ids).not.toContain(older);
      expect(hits.find((hit) => hit.experienceId === weak)?.hybrid).toEqual(
        expect.objectContaining({ lexicalRank: null, lexicalSimilarity: null }),
      );
      for (const hit of hits) {
        if (hit.hybrid?.lexicalRank != null) {
          expect(hit.hybrid.lexicalSimilarity).toBeGreaterThanOrEqual(
            RAG_LEXICAL_SIMILARITY_THRESHOLD,
          );
        }
      }
    });

    it('counts the VERIFIED rows only', async () => {
      await verified(unit(1), UNRELATED);
      await verified(unit(2), LEXICAL_TWIN);
      await insert(unit(3), UNRELATED);

      await expect(repos.query.countVerified()).resolves.toBe(2);
    });

    it('lets the planner serve the k-NN step from the HNSW index', async () => {
      await verified(unit(1), UNRELATED);
      const query = vectorSearchQuery(
        {
          experiences: qualifiedTable(dataSource, 'rag_experiences'),
          runs: qualifiedTable(dataSource, 'message_understanding_runs'),
          rawMessages: qualifiedTable(dataSource, 'raw_messages'),
        },
        {
          embedding: toPgVectorLiteral(unit(1)),
          topK: 3,
          embeddingProvider: EMBEDDING_PROVIDER_NAMES.local,
          versions: currentRagCompatibility({
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          }),
        },
      );
      // A handful of rows makes a scan plus sort cheaper than the HNSW index,
      // so both are disabled to show that the ordering is index-compatible.
      const plan = await dataSource.transaction(async (manager) => {
        await manager.query('SET LOCAL enable_seqscan = off');
        await manager.query('SET LOCAL enable_sort = off');
        const rows = await manager.query<Array<{ 'QUERY PLAN': string }>>(
          `EXPLAIN ${query.text}`,
          query.values,
        );
        return rows.map((row) => row['QUERY PLAN']).join('\n');
      });

      expect(plan).toContain(`Index Scan using ${RAG_EXPERIENCES_HNSW_INDEX}`);
    });

    it('lets the planner serve the lexical branch from the trigram index', async () => {
      await verified(unit(-3), LEXICAL_TWIN);
      const query = hybridSearchQuery(
        {
          experiences: qualifiedTable(dataSource, 'rag_experiences'),
          runs: qualifiedTable(dataSource, 'message_understanding_runs'),
          rawMessages: qualifiedTable(dataSource, 'raw_messages'),
        },
        {
          embedding: toPgVectorLiteral(unit(1)),
          queryText: QUERY_TEXT,
          topK: 3,
          embeddingProvider: EMBEDDING_PROVIDER_NAMES.local,
          versions: currentRagCompatibility({
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          }),
        },
      );
      // A handful of rows makes a sequential scan cheaper; disabling it shows
      // that the `%` predicate is index-compatible.
      const plan = await dataSource.transaction(async (manager) => {
        await manager.query('SET LOCAL enable_seqscan = off');
        const rows = await manager.query<Array<{ 'QUERY PLAN': string }>>(
          `EXPLAIN ${query.text}`,
          query.values,
        );
        return rows.map((row) => row['QUERY PLAN']).join('\n');
      });

      expect(plan).toContain(
        `Bitmap Index Scan on ${RAG_EXPERIENCES_TRIGRAM_INDEX}`,
      );
      expect(plan).toMatch(/Index Cond: \(canonical_text % /);
    });

    /** Inserts a CANDIDATE experience for a fresh message and run. */
    async function insert(
      embedding: number[],
      canonicalText: string,
      versions: Partial<{
        embeddingProvider: string;
        canonicalizerVersion: string;
      }> = {},
    ): Promise<string> {
      const raw = await dataSource.getRepository(RawMessage).save(
        dataSource.getRepository(RawMessage).create({
          sourceId: source.id,
          externalMessageId: `m-${randomUUID()}`,
          text: canonicalText,
          publishedAt: new Date(),
          receivedAt: new Date(),
          processingStatus: ProcessingStatus.PROCESSED,
        }),
      );
      const run = await dataSource.getRepository(MessageUnderstandingRun).save(
        dataSource.getRepository(MessageUnderstandingRun).create({
          rawMessageId: raw.id,
          status: UnderstandingRunStatus.COMPLETED,
          processingPath: ProcessingPath.DETERMINISTIC,
          pipelineVersion: PROCESSING_PIPELINE_VERSION,
          schemaVersion: '5',
          currentMessageSnapshot: { text: canonicalText },
          resolvedClaims: [],
        }),
      );
      const saved = await repos.write.saveCandidateFromUnderstandingRun({
        messageUnderstandingRunId: run.id,
        rawMessageId: raw.id,
        sourceId: source.id,
        normalizedText: canonicalText,
        canonicalText,
        contextRepresentation: canonicalText,
        contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
        contextHash: randomUUID(),
        embedding,
        locationPlaceholders: {},
        claimSkeleton: [],
        resolvedClaims: [],
        replyContextMetadata: null,
        processingPath: ProcessingPath.DETERMINISTIC,
        embeddingProvider:
          versions.embeddingProvider ?? EMBEDDING_PROVIDER_NAMES.local,
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
        embeddingVersion: RAG_EMBEDDING_VERSION,
        canonicalizerVersion:
          versions.canonicalizerVersion ?? RAG_CANONICALIZER_VERSION,
        skeletonVersion: RAG_SKELETON_VERSION,
        pipelineVersion: PROCESSING_PIPELINE_VERSION,
        schemaVersion: RAG_SCHEMA_VERSION,
      });
      return saved.id;
    }

    /** Inserts an experience and marks it VERIFIED, bypassing the gate. */
    async function verified(
      embedding: number[],
      canonicalText: string,
      versions: Parameters<typeof insert>[2] = {},
    ): Promise<string> {
      const id = await insert(embedding, canonicalText, versions);
      await dataSource.query(
        `UPDATE "${SCHEMA}".rag_experiences SET quality_status = 'VERIFIED' WHERE id = $1`,
        [id],
      );
      return id;
    }
  },
);
