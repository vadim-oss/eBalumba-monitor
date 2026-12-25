/**
 * RAG worker deferrals on real PostgreSQL: a run whose capture failed stays
 * deferred for a worker instance created afterwards (a restart), and comes
 * back once its `next_attempt_at` has passed. Skipped unless
 * POSTGRES_INTEGRATION_TEST=true (npm run test:pg-integration).
 */
import { randomUUID } from 'crypto';
import { Logger } from '@nestjs/common';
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
import type { AppConfig } from '../common/config/app-config.service';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';
import { Source } from '../source/entities/source.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagExperience } from './entities/rag-experience.entity';
import { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import {
  RagWorkerDeferral,
  RagWorkerStage,
} from './entities/rag-worker-deferral.entity';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import { ragExperienceRepositories } from './testing/rag-experience-repositories.fixture';
import { RagWorkerDeferralRepository } from './rag-worker-deferral.repository';
import {
  RAG_WORKER_RETRY_DELAY_MS,
  RagBackgroundWorker,
} from './rag-background.worker';
import type { RagExperienceCaptureService } from './rag-experience-capture.service';
import type { RagShadowEvaluationService } from './rag-shadow-evaluation.service';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from './rag.constants';
import { PROCESSING_PIPELINE_VERSION } from '../processing/pipeline-version';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_rag_worker_deferral';

const CONFIG = {
  rag: {
    topK: () => 5,
    retrievalMode: () => 'vector' as const,
    captureEnabled: () => true,
    shadowRetrievalEnabled: () => false,
    workerBatchSize: () => 20,
    workerConcurrency: () => 1,
    workerIntervalMs: () => 60_000,
  },
  ai: {
    embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
    embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
    embeddingProviderName: () => 'local-transformers',
  },
} as AppConfig;

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'RagBackgroundWorker deferrals on PostgreSQL',
  () => {
    let dataSource: DataSource;
    let runId: string;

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
          RagWorkerDeferral,
        ],
        synchronize: false,
      });
      await dataSource.initialize();
      await assertPgIntegrationExtensions(dataSource);
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();

      const source = await dataSource.getRepository(Source).save(
        dataSource.getRepository(Source).create({
          name: 'it-worker-deferral',
          type: SourceType.DATASET,
          externalId: `it-${randomUUID()}`,
          enabled: true,
          trustWeight: 0.5,
        }),
      );
      const raw = await dataSource.getRepository(RawMessage).save(
        dataSource.getRepository(RawMessage).create({
          sourceId: source.id,
          externalMessageId: `deferral-${randomUUID()}`,
          text: 'tornado in Riverton',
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
          currentMessageSnapshot: { normalizedText: 'tornado in riverton' },
          resolvedClaims: [],
        }),
      );
      runId = run.id;
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    beforeEach(() => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    /** A fresh worker over fresh repositories, as after a process restart. */
    function newWorker(save: jest.Mock): RagBackgroundWorker {
      const corpus = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );
      const repos = ragExperienceRepositories(dataSource, CONFIG, corpus);
      return new RagBackgroundWorker(
        repos.query,
        new RagWorkerDeferralRepository(dataSource),
        {
          saveCandidateFromUnderstandingRun: save,
        } as unknown as RagExperienceCaptureService,
        { evaluateForRun: jest.fn() } as unknown as RagShadowEvaluationService,
        CONFIG,
      );
    }

    it('keeps a failed capture deferred across a restart and retries it once due', async () => {
      const failing = jest.fn().mockRejectedValue(new Error('embedding down'));
      expect(await newWorker(failing).processPending()).toEqual({
        processed: 0,
        skipped: 1,
      });

      const deferral = await dataSource
        .getRepository(RagWorkerDeferral)
        .findOneByOrFail({
          messageUnderstandingRunId: runId,
          stage: RagWorkerStage.CAPTURE,
        });
      const [{ now }] = await dataSource.query<Array<{ now: Date }>>(
        'SELECT now() AS now',
      );
      const delayMs = deferral.nextAttemptAt.getTime() - now.getTime();
      expect(delayMs).toBeGreaterThan(RAG_WORKER_RETRY_DELAY_MS - 60_000);
      expect(delayMs).toBeLessThanOrEqual(RAG_WORKER_RETRY_DELAY_MS);

      const save = jest.fn().mockResolvedValue({ status: 'saved' });
      const restarted = newWorker(save);
      expect(await restarted.processPending()).toEqual({
        processed: 0,
        skipped: 0,
      });
      expect(save).not.toHaveBeenCalled();

      await dataSource
        .getRepository(RagWorkerDeferral)
        .update(
          { messageUnderstandingRunId: runId, stage: RagWorkerStage.CAPTURE },
          { nextAttemptAt: new Date(now.getTime() - 1_000) },
        );
      expect(await restarted.processPending()).toEqual({
        processed: 1,
        skipped: 0,
      });
      expect(save).toHaveBeenCalledWith(runId);
    });

    it('a second failure moves the same deferral row forward', async () => {
      const deferrals = dataSource.getRepository(RagWorkerDeferral);
      await deferrals.update(
        { messageUnderstandingRunId: runId, stage: RagWorkerStage.CAPTURE },
        { nextAttemptAt: new Date(0) },
      );
      const failing = jest.fn().mockRejectedValue(new Error('embedding down'));
      await newWorker(failing).processPending();

      const rows = await deferrals.findBy({ messageUnderstandingRunId: runId });
      expect(rows).toHaveLength(1);
      expect(rows[0].nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });
  },
);
