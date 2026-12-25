/**
 * Real PostgreSQL check that rag:corpus:revalidate only reads. Skipped unless
 * POSTGRES_INTEGRATION_TEST=true; runs in its own it_* schema.
 */
import { randomUUID } from 'crypto';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../../test/pg-integration-schema';
import {
  MessageClass,
  MessageDecision,
  ProcessingPath,
  ProcessingStatus,
  SourceType,
  UnderstandingRunStatus,
} from '../../common/enums';
import { AppConfig } from '../../common/config/app-config.service';
import { Source } from '../../source/entities/source.entity';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { RagExperience } from '../entities/rag-experience.entity';
import { RagCorpusState } from '../entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from '../entities/rag-shadow-evaluation.entity';
import {
  ragExperienceRepositories,
  type RagExperienceRepositories,
} from '../testing/rag-experience-repositories.fixture';
import { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { l2Normalize } from '../../ai/embeddings/embedding-vector';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from '../rag.constants';
import { PROCESSING_PIPELINE_VERSION } from '../../processing/pipeline-version';
import {
  corruptedIntegrityRepresentation,
  validIntegrityRepresentation,
} from '../dataset/fixtures/integrity-rows';
import { CorpusAuditReader } from './corpus-revalidation.reader';
import { AUDIT_EXPECTED } from './fixtures/audit-rows';
import {
  REVALIDATE_ARTIFACT_FORMAT_VERSION,
  buildRevalidationArtifact,
  buildRevalidationPayload,
  payloadSha256,
  verifyRevalidationArtifact,
  type ExperienceAuditRow,
} from './corpus-revalidation';
import { isCompleteDbIdentity, type DbIdentity } from './db-identity';
import { RAG_INTEGRITY_VALIDATOR_VERSION } from '../rag-experience-integrity';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../../common/config/integration-test-env';
import { describeWhen } from '../../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_rag_revalidate';

function unit(seed: number): number[] {
  const vector = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  vector[0] = seed;
  vector[1] = 1;
  return l2Normalize(vector);
}

describeWhen(enabled, SKIP_REASONS.postgres)(
  'rag:corpus:revalidate PostgreSQL (read-only)',
  () => {
    let dataSource: DataSource;
    let repos: RagExperienceRepositories;
    let corpus: RagCorpusRevisionService;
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
        entities: [
          Source,
          RawMessage,
          MessageUnderstandingRun,
          RagExperience,
          RagCorpusState,
          RagShadowEvaluation,
        ],
        synchronize: false,
      });
      await dataSource.initialize();
      await assertPgIntegrationExtensions(dataSource);
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
      corpus = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );
      repos = ragExperienceRepositories(
        dataSource,
        {
          rag: { topK: () => 5 },
          ai: {
            embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
            embeddingProviderName: () => 'local-transformers',
          },
        } as AppConfig,
        corpus,
      );
      source = await dataSource.getRepository(Source).save(
        dataSource.getRepository(Source).create({
          name: 'it-revalidate',
          type: SourceType.DATASET,
          externalId: `it-${randomUUID()}`,
          enabled: true,
          trustWeight: 0.5,
        }),
      );
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    async function experience(
      label: string,
      representation: Record<string, unknown>,
      options: {
        verify?: 'gate' | 'bypass';
        rawStatus?: ProcessingStatus;
      } = {},
    ): Promise<string> {
      const raw = await dataSource.getRepository(RawMessage).save(
        dataSource.getRepository(RawMessage).create({
          sourceId: source.id,
          externalMessageId: `${label}-${randomUUID()}`,
          text: 'secret message text',
          publishedAt: new Date(),
          receivedAt: new Date(),
          processingStatus: options.rawStatus ?? ProcessingStatus.PROCESSED,
        }),
      );
      const run = await dataSource.getRepository(MessageUnderstandingRun).save(
        dataSource.getRepository(MessageUnderstandingRun).create({
          rawMessageId: raw.id,
          status: UnderstandingRunStatus.COMPLETED,
          processingPath: ProcessingPath.DETERMINISTIC,
          pipelineVersion: PROCESSING_PIPELINE_VERSION,
          schemaVersion: '5',
          currentMessageSnapshot: {},
          resolvedClaims: [],
        }),
      );
      await repos.write.saveCandidateFromUnderstandingRun({
        messageUnderstandingRunId: run.id,
        rawMessageId: raw.id,
        sourceId: source.id,
        normalizedText: 'secret message text',
        canonicalText: 'secret COMMUNITY_1_1',
        contextRepresentation: 'secret COMMUNITY_1_1',
        contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
        contextHash: 'h',
        embedding: unit(label.length),
        replyContextMetadata: null,
        processingPath: ProcessingPath.DETERMINISTIC,
        embeddingProvider: 'local-transformers',
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
        embeddingVersion: RAG_EMBEDDING_VERSION,
        canonicalizerVersion: RAG_CANONICALIZER_VERSION,
        skeletonVersion: RAG_SKELETON_VERSION,
        pipelineVersion: PROCESSING_PIPELINE_VERSION,
        schemaVersion: RAG_SCHEMA_VERSION,
        messageDecision: MessageDecision.ACTIONABLE,
        messageClass: MessageClass.THREAT,
        ...representation,
      } as never);
      const exp = await dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ messageUnderstandingRunId: run.id });
      if (options.verify === 'gate') {
        await repos.quality.markVerified(exp.id);
      } else if (options.verify === 'bypass') {
        // Rows marked VERIFIED in SQL, bypassing the promotion gate.
        await dataSource.query(
          `UPDATE "${SCHEMA}".rag_experiences SET quality_status = 'VERIFIED' WHERE id = $1`,
          [exp.id],
        );
      }
      return exp.id;
    }

    async function state() {
      return {
        rows: await dataSource.query<
          Array<{
            id: string;
            quality_status: string;
            retracted_at: string | null;
            updated_at: string;
          }>
        >(
          `SELECT id, quality_status, retracted_at::text, updated_at::text FROM "${SCHEMA}".rag_experiences ORDER BY id`,
        ),
        revision: await corpus.currentRevision(),
      };
    }

    it('audits the active VERIFIED corpus without writing anything', async () => {
      const valid = await experience('valid', validIntegrityRepresentation(), {
        verify: 'gate',
      });
      const bad = await experience('bad', corruptedIntegrityRepresentation(), {
        verify: 'bypass',
      });
      const multi = await experience(
        'multi',
        {
          ...corruptedIntegrityRepresentation(),
          messageDecision: MessageDecision.UNRESOLVED,
        },
        { verify: 'bypass' },
      );
      const versionOnly = await experience(
        'version-only',
        validIntegrityRepresentation(),
        { verify: 'gate' },
      );
      await dataSource.query(
        `UPDATE "${SCHEMA}".rag_experiences SET canonicalizer_version = '3' WHERE id = $1`,
        [versionOnly],
      );
      const skipped = await experience(
        'skipped',
        corruptedIntegrityRepresentation(),
        {
          verify: 'bypass',
          rawStatus: ProcessingStatus.SKIPPED,
        },
      );
      const retracted = await experience(
        'retracted',
        corruptedIntegrityRepresentation(),
        { verify: 'bypass' },
      );
      await repos.promotion.retract(retracted);
      await experience('candidate', corruptedIntegrityRepresentation());
      const before = await state();

      const audit = new Client({
        host: pgEnv.host,
        port: pgEnv.port,
        user: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        application_name: 'rag-corpus-revalidate',
        options: '-c default_transaction_read_only=on',
      });
      await audit.connect();
      const statements: string[] = [];
      const recording = {
        query: async (sql: string, params?: unknown[]) => {
          statements.push(sql.trim().split(/\s+/)[0] ?? '');
          return audit.query(sql, params as never);
        },
      };
      const rows: ExperienceAuditRow[] = [];
      let revision: number | null = null;
      let target: DbIdentity | null = null;
      try {
        const reader = new CorpusAuditReader(recording as never, {
          schema: SCHEMA,
        });
        try {
          await reader.begin();
          target = await reader.identity({ host: 'config-host', port: 1 });
          revision = await reader.corpusRevision();
          for await (const batch of reader.activeVerified(2)) {
            rows.push(...batch);
          }
        } finally {
          await reader.end();
        }
        // The session itself refuses writes.
        await audit.query('BEGIN');
        await expect(
          audit.query(
            `UPDATE "${SCHEMA}".rag_experiences SET quality_status = 'REJECTED'`,
          ),
        ).rejects.toThrow(/read-only transaction/);
        await audit.query('ROLLBACK');
      } finally {
        await audit.end();
      }
      if (!target || revision == null) {
        throw new Error('The audit read neither target identity nor revision');
      }
      const payload = buildRevalidationPayload({
        target,
        rows,
        corpusRevision: revision,
        expected: AUDIT_EXPECTED,
      });

      expect(new Set(statements)).toEqual(
        new Set(['BEGIN', 'SHOW', 'SELECT', 'ROLLBACK']),
      );
      expect(await state()).toEqual(before);
      expect(revision).toBe(before.revision);
      expect(payload.rows.map((row) => row.id).sort()).toEqual(
        [valid, bad, multi, versionOnly, skipped].sort(),
      );
      expect(payload.invalidRows.map((item) => item.id).sort()).toEqual(
        [bad, multi, skipped].sort(),
      );
      expect(payload.categories.validButVersionIncompatible.ids).toEqual([
        versionOnly,
      ]);
      expect(payload.categories.multiReason.ids).toEqual([multi]);
      expect(payload.categories.invalidOutsideRetrievalScope.ids).toEqual([
        skipped,
      ]);
      expect(payload.rows.find((row) => row.id === valid)?.scope).toMatchObject(
        {
          runPresent: true,
          rawPresent: true,
          embeddingPresent: true,
          inRetrievalScope: true,
        },
      );
      expect(JSON.stringify(payload)).not.toContain('secret');
      expect(isCompleteDbIdentity(target)).toBe(true);
      expect(target).toMatchObject({
        database: pgEnv.database,
        schema: SCHEMA,
      });
      // Only the presence of the embedding is read, never the vector.
      expect(rows.find((row) => row.id === valid)?.embeddingPresent).toBe(true);
      expect(JSON.stringify(rows)).not.toMatch(/\[\s*-?0\.\d+,/);

      // Target identity matches what the server reports independently.
      const [server] = await dataSource.query<
        Array<{
          database: string;
          oid: string;
          version: string;
          addr: string | null;
          port: number | null;
        }>
      >(
        `SELECT current_database() AS database,
                (SELECT oid FROM pg_database WHERE datname = current_database())::text AS oid,
                current_setting('server_version_num') AS version,
                host(inet_server_addr()) AS addr,
                inet_server_port() AS port`,
      );
      expect(target).toMatchObject({
        database: server.database,
        databaseOid: server.oid,
        schema: SCHEMA,
        serverVersionNum: server.version,
      });
      if (server.addr !== null) {
        expect(target).toMatchObject({
          host: server.addr,
          port: server.port,
          hostSource: 'server',
        });
      } else {
        expect(target.hostSource).toBe('config');
      }

      // Policy version and the artifact hash.
      expect(payload.codeVersions.integrityValidatorVersion).toBe(
        RAG_INTEGRITY_VALIDATOR_VERSION,
      );
      const artifact = buildRevalidationArtifact(payload, 'now');
      expect(artifact.formatVersion).toBe(REVALIDATE_ARTIFACT_FORMAT_VERSION);
      expect(artifact.formatVersion).toBe(4);
      expect(artifact.payloadSha256).toBe(payloadSha256(payload));
      expect(
        verifyRevalidationArtifact(JSON.parse(JSON.stringify(artifact))),
      ).toEqual([]);
    });

    it('collapses copies of one source message exactly as the retrieval SQL does', async () => {
      const post = (
        externalId: string | null,
        sourceId: string | null = 'orig-source',
      ) => ({
        originalSourceId: sourceId,
        originalExternalMessageId: externalId,
      });
      const valid = () => validIntegrityRepresentation();
      const verified = { verify: 'gate' as const };
      const stamp = async (
        id: string,
        updatedAt: string,
        datasetCreatedAt: string | null,
      ): Promise<void> => {
        await dataSource.query(
          `UPDATE "${SCHEMA}".rag_experiences
             SET updated_at = $2::timestamp, dataset_created_at = $3::timestamptz
           WHERE id = $1`,
          [id, updatedAt, datasetCreatedAt],
        );
      };
      // Same post, updated_at apart by one microsecond.
      const olderMicro = await experience(
        'a',
        { ...valid(), ...post('1') },
        verified,
      );
      const newerMicro = await experience(
        'b',
        { ...valid(), ...post('1') },
        verified,
      );
      await stamp(olderMicro, '2026-01-01 00:00:00.000001', null);
      await stamp(newerMicro, '2026-01-01 00:00:00.000002', null);
      // Same post, equal timestamps: the greater id is retained.
      const tieOne = await experience(
        'c',
        { ...valid(), ...post('2') },
        verified,
      );
      const tieTwo = await experience(
        'd',
        { ...valid(), ...post('2') },
        verified,
      );
      await stamp(tieOne, '2026-01-01 00:00:00.5', null);
      await stamp(tieTwo, '2026-01-01 00:00:00.5', null);
      // Same post: a dataset row beats a newer runtime row (NULLS LAST).
      const dated = await experience(
        'e',
        { ...valid(), ...post('3') },
        verified,
      );
      const undated = await experience(
        'f',
        { ...valid(), ...post('3') },
        verified,
      );
      await stamp(dated, '2025-01-01 00:00:00', '2025-06-01 00:00:00+00');
      await stamp(undated, '2026-01-01 00:00:00', null);
      // Empty original ids are present, so the two rows are one message.
      const emptyOld = await experience(
        'g',
        { ...valid(), ...post('', '') },
        verified,
      );
      const emptyNew = await experience(
        'h',
        { ...valid(), ...post('', '') },
        verified,
      );
      await stamp(emptyOld, '2026-01-01 00:00:00', null);
      await stamp(emptyNew, '2026-01-02 00:00:00', null);
      // Without original ids the raw message is the identity.
      const rawOnly = await experience(
        'i',
        { ...valid(), ...post(null, null) },
        verified,
      );

      const hits = await repos.query.searchVerifiedExperience({
        embedding: unit(1),
        topK: 100,
      });
      const audit = new Client({
        host: pgEnv.host,
        port: pgEnv.port,
        user: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
      });
      await audit.connect();
      const rows: ExperienceAuditRow[] = [];
      let target: DbIdentity | null = null;
      try {
        const reader = new CorpusAuditReader(audit, { schema: SCHEMA });
        try {
          await reader.begin();
          target = await reader.identity({ host: 'config-host', port: 1 });
          for await (const batch of reader.activeVerified(3)) {
            rows.push(...batch);
          }
        } finally {
          await reader.end();
        }
      } finally {
        await audit.end();
      }
      if (!target) {
        throw new Error('The audit read no target identity');
      }
      const payload = buildRevalidationPayload({
        target,
        rows,
        corpusRevision: await corpus.currentRevision(),
        expected: AUDIT_EXPECTED,
      });

      const collapsedIds = new Set(
        payload.identityCollapse.collapsed.map((item) => item.id),
      );
      const retainedInMemory = payload.rows
        .filter(
          (row) => row.scope.inRetrievalScope && !collapsedIds.has(row.id),
        )
        .map((row) => row.id)
        .sort();
      expect(retainedInMemory).toEqual(
        hits.map((hit) => hit.experienceId).sort(),
      );
      expect(payload.identityCollapse.retained).toBe(retainedInMemory.length);
      const retainedOf = (id: string) =>
        payload.identityCollapse.collapsed.find((item) => item.id === id)
          ?.retainedId;
      expect(retainedOf(olderMicro)).toBe(newerMicro);
      expect(retainedOf(tieOne < tieTwo ? tieOne : tieTwo)).toBe(
        tieOne < tieTwo ? tieTwo : tieOne,
      );
      expect(retainedOf(undated)).toBe(dated);
      expect(retainedOf(emptyOld)).toBe(emptyNew);
      expect(collapsedIds.has(rawOnly)).toBe(false);
    });
  },
);
