/**
 * Real PostgreSQL dataset import e2e. Skipped unless POSTGRES_INTEGRATION_TEST=true.
 */
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  ProcessingStatus,
  RagQualityStatus,
  SourceType,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { Source } from '../source/entities/source.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagExperience } from './entities/rag-experience.entity';
import { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import {
  ragExperienceRepositories,
  type RagExperienceRepositories,
} from './testing/rag-experience-repositories.fixture';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import {
  datasetSourceExternalId,
  DatasetImportIntegrityError,
  RagDatasetImportService,
} from './testing/dataset-import';
import { evaluateGolden } from './dataset/eval-report';
import { resolveFromVerifiedNeighbors } from './local-experience-resolver';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
} from './rag.constants';
import {
  E2E_IDS,
  e2eStubEmbedding,
  writeVerifiedE2eDataset,
} from './dataset/fixtures/e2e-dataset';
import {
  completeFixtureRows,
  rewriteRowFields,
} from './dataset/fixtures/dataset-test-utils';
import {
  corruptedIntegrityRepresentation,
  validIntegrityRepresentation,
} from './dataset/fixtures/integrity-rows';
import { RagIntegrityViolationError } from './verified-promotion-policy';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_rag_dataset_e2e';

describeWhen(enabled, SKIP_REASONS.postgres)('dataset PostgreSQL e2e', () => {
  let dataSource: DataSource;
  let repos: RagExperienceRepositories;
  let corpus: RagCorpusRevisionService;
  let importer: RagDatasetImportService;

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
        rag: {
          topK: () => 5,
          retrievalMode: () => 'vector' as const,
          vectorAutoResolveThreshold: () => 0.95,
          minVerifiedNeighbors: () => 1,
          minSkeletonAgreement: () => 0,
        },
        ai: {
          embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
          embeddingProviderName: () => 'local-transformers',
        },
      } as AppConfig,
      corpus,
    );
    importer = new RagDatasetImportService(
      dataSource,
      repos.write,
      repos.promotion,
      corpus,
      {
        rag: {
          topK: () => 5,
          retrievalMode: () => 'vector' as const,
          vectorAutoResolveThreshold: () => 0.95,
          minVerifiedNeighbors: () => 1,
          minSkeletonAgreement: () => 0,
        },
        ai: {
          embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
          embeddingProviderName: () => 'local-transformers',
        },
      } as AppConfig,
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.destroy();
    }
  });

  it('imports the fixture pipeline into Postgres without mixing golden into retrieval', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-pg-e2e-'));
    try {
      await writeVerifiedE2eDataset(dir);
      const before = await corpus.currentRevision();
      const first = await importer.importFromDirectory({
        datasetDir: dir,
      });
      expect(first.created).toBeGreaterThan(0);
      expect(first.promoted).toBe(7);
      expect(await corpus.currentRevision()).toBe(before + 1);
      expect(await dataSource.getRepository(Source).count()).toBeGreaterThan(0);
      expect(await dataSource.getRepository(RawMessage).count()).toBe(
        first.created,
      );
      expect(
        await dataSource.getRepository(MessageUnderstandingRun).count(),
      ).toBe(first.created);
      expect(await dataSource.getRepository(RagExperience).count()).toBe(
        first.created,
      );

      const verified = await dataSource.getRepository(RagExperience).find({
        where: { qualityStatus: RagQualityStatus.VERIFIED },
      });
      expect(verified).toHaveLength(7);
      expect(verified.every((row) => row.datasetRowId !== E2E_IDS.child)).toBe(
        true,
      );
      expect(verified.every((row) => row.datasetRowId !== E2E_IDS.golden)).toBe(
        true,
      );
      const golden = await dataSource.getRepository(RagExperience).findOneBy({
        datasetRowId: E2E_IDS.golden,
      });
      expect(golden?.datasetSplit).toBe('GOLDEN_HOLDOUT');
      expect(golden?.qualityStatus).toBe(RagQualityStatus.CANDIDATE);

      const hits = await repos.query.searchVerifiedExperience({
        embedding: e2eStubEmbedding('High winds heading to Port Aldin'),
        topK: 20,
      });
      expect(hits.some((hit) => hit.experienceId === golden?.id)).toBe(false);

      const revision = await corpus.currentRevision();
      const second = await importer.importFromDirectory({
        datasetDir: dir,
      });
      expect(second.created).toBe(0);
      expect(second.reused).toBe(first.created);
      expect(second.promoted).toBe(0);
      expect(await corpus.currentRevision()).toBe(revision);

      const otherDir = await mkdtemp(join(tmpdir(), 'rag-pg-e2e-v2-'));
      try {
        await writeFile(
          join(otherDir, 'manifest.json'),
          JSON.stringify({
            datasetVersion: '2',
            sourceDumpHash: 'other-dump',
            embeddingModel: 'Xenova/multilingual-e5-small',
            embeddingRevision: 'e5-passage-query-v1',
            embeddingDimensions: 384,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            reviewed: true,
          }),
          'utf8',
        );
        await writeFile(
          join(otherDir, 'messages.jsonl'),
          `${JSON.stringify({
            id: E2E_IDS.c1,
            sourceId: 'src-e2e',
            externalMessageId: '1',
            text: 'other',
            normalizedText: 'other',
            canonicalText: 'other',
            publishedAt: new Date().toISOString(),
            embedding: e2eStubEmbedding('other'),
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            sourceNamespace: null,
            sourceEmojiTokens: [],
            sourceEmojiSignature: 'CURRENT',
            contextRepresentation: '{"current":"","replies":[]}',
            embeddingRevision: 'e5-passage-query-v1',
            quality: 'VERIFIED',
            reviewed: true,
            split: 'VERIFIED_CORPUS',
            clusterId: 'other',
            resolvedClaims: [],
          })}\n`,
          'utf8',
        );
        await completeFixtureRows(otherDir);
        const other = await importer.importFromDirectory({
          datasetDir: otherDir,
        });
        expect(other.created).toBe(1);
        expect(
          await dataSource.getRepository(RagExperience).count({
            where: {
              datasetVersion: '1',
              datasetRowId: E2E_IDS.c1,
            },
          }),
        ).toBe(1);
        expect(
          await dataSource.getRepository(RagExperience).count({
            where: {
              datasetVersion: '2',
              datasetRowId: E2E_IDS.c1,
            },
          }),
        ).toBe(1);
      } finally {
        await rm(otherDir, { recursive: true, force: true });
      }

      const report = (await evaluateGolden(dir, {
        embedQuery: async (text) => e2eStubEmbedding(text),
      })) as { acceptance: { passed: boolean }; goldenCount: number };
      expect(report.goldenCount).toBeGreaterThan(0);
      expect(report.acceptance.passed).toBe(true);

      const beforeFix = await corpus.currentRevision();
      // A corrected review keeps only c1 VERIFIED.
      for (const id of [
        E2E_IDS.c2,
        E2E_IDS.c3,
        E2E_IDS.country,
        E2E_IDS.state,
        E2E_IDS.settlement,
        E2E_IDS.parent,
      ]) {
        await rewriteRowFields(dir, id, { quality: 'SILVER', reviewed: false });
      }
      const demotedImport = await importer.importFromDirectory({
        datasetDir: dir,
      });
      expect(demotedImport.demoted).toBe(6);
      expect(demotedImport.promoted).toBe(0);
      expect(await corpus.currentRevision()).toBe(beforeFix + 1);
      const stillVerified = await dataSource.getRepository(RagExperience).find({
        where: {
          datasetVersion: '1',
          qualityStatus: RagQualityStatus.VERIFIED,
        },
      });
      expect(stillVerified).toHaveLength(1);
      expect(stillVerified[0]?.datasetRowId).toBe(E2E_IDS.c1);
      const demoteRevision = await corpus.currentRevision();
      const third = await importer.importFromDirectory({ datasetDir: dir });
      expect(third.promoted).toBe(0);
      expect(third.demoted).toBe(0);
      expect(await corpus.currentRevision()).toBe(demoteRevision);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses an unreviewed dataset before writing rows', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-pg-unreviewed-'));
    try {
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: 'u1',
          sourceDumpHash: 'u',
          reviewed: false,
        }),
        'utf8',
      );
      await writeFile(join(dir, 'messages.jsonl'), '{}\n', 'utf8');
      const before = await dataSource.getRepository(RagExperience).count();
      await expect(
        importer.importFromDirectory({ datasetDir: dir }),
      ).rejects.toThrow(/not reviewed/);
      expect(await dataSource.getRepository(RagExperience).count()).toBe(
        before,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps dataset v1 experience when v2 reuses the same telegram ids', async () => {
    const live = await dataSource.getRepository(Source).save(
      dataSource.getRepository(Source).create({
        name: 'live-telegram',
        type: SourceType.TELEGRAM,
        externalId: 'source-a',
        enabled: true,
        trustWeight: 1,
      }),
    );
    const liveRaw = await dataSource.getRepository(RawMessage).save(
      dataSource.getRepository(RawMessage).create({
        sourceId: live.id,
        externalMessageId: '100',
        text: 'live',
        normalizedText: 'live',
        publishedAt: new Date('2026-01-01T00:00:00.000Z'),
        receivedAt: new Date(),
        processingStatus: ProcessingStatus.PENDING,
      }),
    );

    const v1Dir = await mkdtemp(join(tmpdir(), 'rag-pg-v1-'));
    const v2Dir = await mkdtemp(join(tmpdir(), 'rag-pg-v2-'));
    try {
      await writeCollisionDataset(v1Dir, {
        datasetVersion: 'v1',
        sourceDumpHash: 'dump-v1',
      });
      await writeCollisionDataset(v2Dir, {
        datasetVersion: 'v2',
        sourceDumpHash: 'dump-v2',
      });
      const first = await importer.importFromDirectory({ datasetDir: v1Dir });
      expect(first.created).toBe(1);
      const revisionAfterV1 = await corpus.currentRevision();
      const second = await importer.importFromDirectory({ datasetDir: v2Dir });
      expect(second.created).toBe(1);

      const experiences = await dataSource.getRepository(RagExperience).find({
        where: { datasetRowId: 'row-1' },
      });
      expect(experiences).toHaveLength(2);
      const v1 = experiences.find((row) => row.datasetVersion === 'v1');
      const v2 = experiences.find((row) => row.datasetVersion === 'v2');
      expect(v1?.sourceDumpHash).toBe('dump-v1');
      expect(v2?.sourceDumpHash).toBe('dump-v2');
      expect(v1?.rawMessageId).not.toBe(v2?.rawMessageId);
      expect(v1?.messageUnderstandingRunId).not.toBe(
        v2?.messageUnderstandingRunId,
      );
      expect(v1?.sourceId).not.toBe(live.id);
      expect(v2?.sourceId).not.toBe(live.id);

      const raws = await dataSource.getRepository(RawMessage).find({
        where: { externalMessageId: '100' },
      });
      expect(raws).toHaveLength(3);
      const datasetRaws = raws.filter((row) => row.id !== liveRaw.id);
      expect(datasetRaws).toHaveLength(2);
      for (const raw of datasetRaws) {
        expect(raw.sourceId).not.toBe(live.id);
        const payload = raw.rawPayload as {
          originalSourceId: string;
          originalExternalMessageId: string;
        };
        expect(payload.originalSourceId).toBe('source-a');
        expect(payload.originalExternalMessageId).toBe('100');
      }

      const runs = await dataSource
        .getRepository(MessageUnderstandingRun)
        .find({
          where: [
            { rawMessageId: datasetRaws[0].id },
            { rawMessageId: datasetRaws[1].id },
          ],
        });
      expect(runs).toHaveLength(2);
      for (const run of runs) {
        const snapshot = run.currentMessageSnapshot as {
          sourceId: string;
          originalSourceId: string;
        };
        expect(snapshot.sourceId).toBe('source-a');
        expect(snapshot.originalSourceId).toBe('source-a');
      }

      expect(
        await dataSource.getRepository(Source).findOneBy({
          type: SourceType.DATASET,
          externalId: datasetSourceExternalId({
            datasetVersion: 'v1',
            sourceDumpHash: 'dump-v1',
            originalSourceId: 'source-a',
          }),
        }),
      ).toBeTruthy();
      expect(
        await dataSource.getRepository(Source).findOneBy({
          type: SourceType.TELEGRAM,
          externalId: 'source-a',
        }),
      ).toMatchObject({ id: live.id, lastExternalMessageId: null });
      expect(
        await dataSource
          .getRepository(RawMessage)
          .findOneBy({ id: liveRaw.id }),
      ).toMatchObject({
        text: 'live',
        processingStatus: ProcessingStatus.PENDING,
      });

      const noopV1 = await importer.importFromDirectory({ datasetDir: v1Dir });
      const noopV2 = await importer.importFromDirectory({ datasetDir: v2Dir });
      expect(noopV1.created).toBe(0);
      expect(noopV1.reused).toBe(1);
      expect(noopV2.created).toBe(0);
      expect(noopV2.reused).toBe(1);
      expect(await corpus.currentRevision()).toBe(revisionAfterV1 + 1);
    } finally {
      await rm(v1Dir, { recursive: true, force: true });
      await rm(v2Dir, { recursive: true, force: true });
    }
  });

  it('collapses one telegram post across dataset revisions to a single neighbour', async () => {
    const embedding = e2eStubEmbedding('same-post');
    const v2Dir = await mkdtemp(join(tmpdir(), 'rag-pg-ret-v2-'));
    const v1Dir = await mkdtemp(join(tmpdir(), 'rag-pg-ret-v1-'));
    const sameChannelDir = await mkdtemp(join(tmpdir(), 'rag-pg-ret-ch-'));
    const twoChannelDir = await mkdtemp(join(tmpdir(), 'rag-pg-ret-2ch-'));
    try {
      await writeCollisionDataset(v2Dir, {
        datasetVersion: 'ret-v2',
        sourceDumpHash: 'dump-ret-v2',
        createdAt: '2026-02-01T00:00:00.000Z',
        embedding,
        representation: kabRepresentation('START'),
      });
      await writeCollisionDataset(v1Dir, {
        datasetVersion: 'ret-v1',
        sourceDumpHash: 'dump-ret-v1',
        createdAt: '2026-01-01T00:00:00.000Z',
        embedding,
        representation: kabRepresentation('END'),
      });
      await importer.importFromDirectory({ datasetDir: v2Dir });
      await importer.importFromDirectory({ datasetDir: v1Dir });
      const copies = await dataSource.getRepository(RagExperience).find({
        where: { datasetRowId: 'row-1', originalSourceId: 'source-a' },
      });
      const revisionCopies = copies.filter(
        (row) =>
          row.datasetVersion === 'ret-v1' || row.datasetVersion === 'ret-v2',
      );
      expect(revisionCopies).toHaveLength(2);
      const hits = await repos.query.searchVerifiedExperience({
        embedding,
        topK: 10,
      });
      const collapsed = hits.filter(
        (hit) => hit.provenance.originalExternalMessageId === '100',
      );
      expect(collapsed).toHaveLength(1);
      expect(collapsed[0]?.provenance.sourceId).toBe('source-a');
      expect(collapsed[0]?.provenance.storageSourceId).not.toBe('source-a');
      expect(collapsed[0]?.resolvedClaims).toMatchObject([
        { kind: 'THREAT', action: 'START' },
      ]);
      const resolved = resolveFromVerifiedNeighbors({
        hits: collapsed,
        queryPlaceholders: {},
        allowlist: {
          currentRegionIds: new Set(),
          replyItems: [],
          defaultRegionId: null,
        },
        similarityThreshold: 0,
        minVerifiedNeighbors: 2,
        minSkeletonAgreement: 0,
        conflictingMargin: 1,
      });
      expect(resolved.neighbourCount).toBe(1);
      expect(resolved.ok).toBe(false);
      if (!resolved.ok) {
        expect(resolved.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
      }

      const sameChannel = await writeMultiRowDataset(sameChannelDir, {
        datasetVersion: 'same-ch',
        sourceDumpHash: 'same-ch',
        createdAt: '2026-03-01T00:00:00.000Z',
        rows: [
          {
            id: 'm1',
            sourceId: 'channel-1',
            externalMessageId: '1',
            embedding,
          },
          {
            id: 'm2',
            sourceId: 'channel-1',
            externalMessageId: '2',
            embedding,
          },
        ],
      });
      await importer.importFromDirectory({ datasetDir: sameChannel });
      const sameHits = (
        await repos.query.searchVerifiedExperience({ embedding, topK: 10 })
      ).filter((hit) => hit.provenance.sourceId === 'channel-1');
      expect(sameHits).toHaveLength(2);
      expect(new Set(sameHits.map((hit) => hit.provenance.sourceId)).size).toBe(
        1,
      );

      const twoChannels = await writeMultiRowDataset(twoChannelDir, {
        datasetVersion: 'two-ch',
        sourceDumpHash: 'two-ch',
        createdAt: '2026-04-01T00:00:00.000Z',
        rows: [
          {
            id: 'c1',
            sourceId: 'channel-a',
            externalMessageId: '1',
            embedding,
          },
          {
            id: 'c2',
            sourceId: 'channel-b',
            externalMessageId: '1',
            embedding,
          },
        ],
      });
      await importer.importFromDirectory({ datasetDir: twoChannels });
      const channelHits = (
        await repos.query.searchVerifiedExperience({ embedding, topK: 10 })
      ).filter(
        (hit) =>
          hit.provenance.sourceId === 'channel-a' ||
          hit.provenance.sourceId === 'channel-b',
      );
      expect(channelHits).toHaveLength(2);
      expect(
        new Set(channelHits.map((hit) => hit.provenance.sourceId)).size,
      ).toBe(2);

      const before = await corpus.currentRevision();
      const noop = await importer.importFromDirectory({ datasetDir: v2Dir });
      expect(noop.created).toBe(0);
      expect(await corpus.currentRevision()).toBe(before);
      const again = await repos.query.searchVerifiedExperience({
        embedding,
        topK: 10,
      });
      expect(
        again.find((hit) => hit.provenance.originalExternalMessageId === '100')
          ?.experienceId,
      ).toBe(collapsed[0]?.experienceId);
    } finally {
      await rm(v1Dir, { recursive: true, force: true });
      await rm(v2Dir, { recursive: true, force: true });
      await rm(sameChannelDir, { recursive: true, force: true });
      await rm(twoChannelDir, { recursive: true, force: true });
    }
  });

  describe('integrity gate on import', () => {
    async function withDatasetDir(body: (dir: string) => Promise<void>) {
      const dir = await mkdtemp(join(tmpdir(), 'rag-pg-integrity-'));
      try {
        await body(dir);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }

    function experiencesOf(datasetVersion: string) {
      return dataSource.getRepository(RagExperience).find({
        where: { datasetVersion },
        order: { datasetRowId: 'ASC' },
      });
    }

    it.each([
      ['VERIFIED', { quality: 'VERIFIED', split: 'VERIFIED_CORPUS' }],
      [
        'GOLDEN_HOLDOUT',
        { quality: 'GOLDEN_HOLDOUT', split: 'GOLDEN_HOLDOUT' },
      ],
    ] as const)(
      'refuses a corrupted reviewed %s row before writing anything',
      async (label, placement) => {
        await withDatasetDir(async (dir) => {
          const datasetVersion = `integrity-${label}`;
          await writeCollisionDataset(dir, {
            datasetVersion,
            sourceDumpHash: `dump-${datasetVersion}`,
            representation: corruptedIntegrityRepresentation(),
            ...placement,
          });
          const revision = await corpus.currentRevision();

          const error = await importer
            .importFromDirectory({ datasetDir: dir })
            .catch((caught: unknown) => caught);

          expect(error).toBeInstanceOf(RagIntegrityViolationError);
          expect(error).toMatchObject({
            operation: 'dataset-import',
            rejected: [
              expect.objectContaining({
                id: 'row-1',
                fatalReasons: ['TARGET_PLACEHOLDER_MISSING'],
              }),
            ],
          });
          expect(
            (error as DatasetImportIntegrityError).extra.sideEffects,
          ).toBeUndefined();
          expect(await experiencesOf(datasetVersion)).toHaveLength(0);
          expect(await corpus.currentRevision()).toBe(revision);
        });
      },
    );

    it('does not re-promote a retracted experience and reports it', async () => {
      await withDatasetDir(async (dir) => {
        const datasetVersion = 'integrity-retracted';
        await writeCollisionDataset(dir, {
          datasetVersion,
          sourceDumpHash: `dump-${datasetVersion}`,
          representation: kabRepresentation('START'),
        });
        await importer.importFromDirectory({ datasetDir: dir });
        const [imported] = await experiencesOf(datasetVersion);
        expect(imported?.qualityStatus).toBe(RagQualityStatus.VERIFIED);
        await repos.promotion.retract(imported.id);

        const report = await importer.importFromDirectory({ datasetDir: dir });

        expect(report.promoted).toBe(0);
        expect(report.skippedRetracted).toEqual({
          count: 1,
          reason: 'RETRACTED_NOT_REPROMOTED',
          ids: [imported.id],
        });
        const [after] = await experiencesOf(datasetVersion);
        expect(after?.qualityStatus).toBe(RagQualityStatus.REJECTED);
        expect(after?.retractedAt).not.toBeNull();

        // The corrected example comes back as a new dataset revision: a new
        // experience, while the retracted one stays retracted.
        await withDatasetDir(async (corrected) => {
          const correctedVersion = `${datasetVersion}-v2`;
          await writeCollisionDataset(corrected, {
            datasetVersion: correctedVersion,
            sourceDumpHash: `dump-${correctedVersion}`,
            representation: kabRepresentation('START'),
          });
          const correctedReport = await importer.importFromDirectory({
            datasetDir: corrected,
          });
          expect(correctedReport).toMatchObject({
            created: 1,
            promoted: 1,
            skippedRetracted: { count: 0 },
          });
          const [fresh] = await experiencesOf(correctedVersion);
          expect(fresh?.id).not.toBe(imported.id);
          expect(fresh?.qualityStatus).toBe(RagQualityStatus.VERIFIED);
          expect(fresh?.retractedAt).toBeNull();
        });
        const [old] = await experiencesOf(datasetVersion);
        expect(old).toMatchObject({
          id: imported.id,
          qualityStatus: RagQualityStatus.REJECTED,
        });
        expect(old?.retractedAt).toEqual(after?.retractedAt);
      });
    });

    it('rolls the sync back and reports the CANDIDATE rows the refused import created', async () => {
      const datasetVersion = 'integrity-sync';
      const sourceDumpHash = 'dump-integrity-sync';
      const createdAt = '2026-04-01T00:00:00.000Z';
      const m1 = {
        id: 'm1',
        sourceId: 'channel-sync',
        externalMessageId: '1',
        embedding: e2eStubEmbedding('m1'),
      };
      await withDatasetDir(async (first) => {
        await writeMultiRowDataset(first, {
          datasetVersion,
          sourceDumpHash,
          createdAt,
          rows: [m1],
        });
        await importer.importFromDirectory({ datasetDir: first });
      });
      const [stored] = await experiencesOf(datasetVersion);
      expect(stored?.qualityStatus).toBe(RagQualityStatus.VERIFIED);
      // Drift: the stored row differs from its (valid) dataset file, so
      // only the in-transaction re-check can see it.
      await dataSource.query(
        `UPDATE "${SCHEMA}".rag_experiences
         SET quality_status = 'CANDIDATE',
             claim_skeleton = '[{"kind":"THREAT","action":"START"}]'::jsonb
         WHERE id = $1`,
        [stored.id],
      );
      const revision = await corpus.currentRevision();

      await withDatasetDir(async (second) => {
        await writeMultiRowDataset(second, {
          datasetVersion,
          sourceDumpHash,
          createdAt,
          rows: [
            m1,
            {
              id: 'm2',
              sourceId: 'channel-sync',
              externalMessageId: '2',
              embedding: e2eStubEmbedding('m2'),
            },
          ],
        });

        const error = await importer
          .importFromDirectory({ datasetDir: second })
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(RagIntegrityViolationError);
        expect(error).toMatchObject({
          operation: 'dataset-import-sync',
          totalRejected: 1,
          extra: { sideEffects: { createdCandidates: 1 } },
        });
        expect((error as Error).message).toContain(
          '1 row(s) created by this run stay CANDIDATE',
        );
      });
      const rows = await experiencesOf(datasetVersion);
      expect(rows.map((row) => [row.datasetRowId, row.qualityStatus])).toEqual([
        ['m1', RagQualityStatus.CANDIDATE],
        ['m2', RagQualityStatus.CANDIDATE],
      ]);
      expect(await corpus.currentRevision()).toBe(revision);
    });
  });
});

/** A structurally valid WILDFIRE claim; the action tells dataset revisions apart. */
function kabRepresentation(action: 'START' | 'END') {
  const valid = validIntegrityRepresentation();
  return {
    ...valid,
    resolvedClaims: valid.resolvedClaims.map((claim) => ({ ...claim, action })),
    claimSkeleton: valid.claimSkeleton.map((item) => ({ ...item, action })),
  };
}

async function writeCollisionDataset(
  dir: string,
  identity: {
    datasetVersion: string;
    sourceDumpHash: string;
    createdAt?: string;
    embedding?: number[];
    /** Claims with their skeleton and placeholders; import validates them. */
    representation?: {
      resolvedClaims: unknown[];
      claimSkeleton: unknown[];
      locationPlaceholders: Record<string, unknown>;
    };
    quality?: 'VERIFIED' | 'GOLDEN_HOLDOUT';
    split?: 'VERIFIED_CORPUS' | 'GOLDEN_HOLDOUT';
  },
): Promise<void> {
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      datasetVersion: identity.datasetVersion,
      sourceDumpHash: identity.sourceDumpHash,
      embeddingModel: 'Xenova/multilingual-e5-small',
      embeddingRevision: 'e5-passage-query-v1',
      embeddingDimensions: 384,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      reviewed: true,
      createdAt: identity.createdAt ?? '2026-01-01T00:00:00.000Z',
    }),
    'utf8',
  );
  await writeFile(
    join(dir, 'messages.jsonl'),
    `${JSON.stringify({
      id: 'row-1',
      sourceId: 'source-a',
      externalMessageId: '100',
      text: identity.datasetVersion,
      normalizedText: identity.datasetVersion,
      canonicalText: identity.datasetVersion,
      publishedAt: '2026-01-01T00:00:00.000Z',
      embedding:
        identity.embedding ?? e2eStubEmbedding(identity.datasetVersion),
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      sourceNamespace: null,
      sourceEmojiTokens: [],
      sourceEmojiSignature: 'CURRENT',
      contextRepresentation: '{"current":"","replies":[]}',
      embeddingRevision: 'e5-passage-query-v1',
      quality: identity.quality ?? 'VERIFIED',
      reviewed: true,
      split: identity.split ?? 'VERIFIED_CORPUS',
      clusterId: 'c-collision',
      resolvedClaims: identity.representation?.resolvedClaims ?? [],
      claimSkeleton: identity.representation?.claimSkeleton ?? [],
      locationPlaceholders: identity.representation?.locationPlaceholders ?? {},
    })}\n`,
    'utf8',
  );
  await completeFixtureRows(dir);
}

async function writeMultiRowDataset(
  dir: string,
  input: {
    datasetVersion: string;
    sourceDumpHash: string;
    createdAt: string;
    rows: Array<{
      id: string;
      sourceId: string;
      externalMessageId: string;
      embedding: number[];
    }>;
  },
): Promise<string> {
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      datasetVersion: input.datasetVersion,
      sourceDumpHash: input.sourceDumpHash,
      embeddingModel: 'Xenova/multilingual-e5-small',
      embeddingRevision: 'e5-passage-query-v1',
      embeddingDimensions: 384,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      reviewed: true,
      createdAt: input.createdAt,
    }),
    'utf8',
  );
  await writeFile(
    join(dir, 'messages.jsonl'),
    `${input.rows
      .map((row) =>
        JSON.stringify({
          id: row.id,
          sourceId: row.sourceId,
          externalMessageId: row.externalMessageId,
          text: row.id,
          normalizedText: row.id,
          canonicalText: row.id,
          publishedAt: '2026-01-01T00:00:00.000Z',
          embedding: row.embedding,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          embeddingRevision: 'e5-passage-query-v1',
          quality: 'VERIFIED',
          reviewed: true,
          split: 'VERIFIED_CORPUS',
          clusterId: `cl-${row.id}`,
          resolvedClaims: [],
        }),
      )
      .join('\n')}\n`,
    'utf8',
  );
  await completeFixtureRows(dir);
  return dir;
}
