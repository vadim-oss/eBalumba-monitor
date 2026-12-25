/**
 * Message-level labels through the real PostgreSQL import. Skipped unless
 * POSTGRES_INTEGRATION_TEST=true (npm run test:pg-integration).
 */
import { mkdtemp, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../../test/pg-integration-schema';
import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
} from '../../common/enums';
import { AppConfig } from '../../common/config/app-config.service';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { Source } from '../../source/entities/source.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { RagExperience } from '../entities/rag-experience.entity';
import { RagCorpusState } from '../entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from '../entities/rag-shadow-evaluation.entity';
import { ragExperienceRepositories } from '../testing/rag-experience-repositories.fixture';
import { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from '../rag.constants';
import { RagDatasetImportService } from '../testing/dataset-import';
import { MessageLevelLabelError } from './message-level-label';
import { E2E_IDS, writeVerifiedE2eDataset } from './fixtures/e2e-dataset';
import { rewriteRowFields } from './fixtures/dataset-test-utils';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../../common/config/integration-test-env';
import { describeWhen } from '../../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_rag_message_level';

const CONFIG = {
  rag: {
    topK: () => 5,
    retrievalMode: () => 'vector' as const,
    vectorAutoResolveThreshold: () => 0.95,
    minVerifiedNeighbors: () => 3,
    minSkeletonAgreement: () => 1,
  },
  ai: {
    embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
    embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
    embeddingProviderName: () => 'local-transformers',
  },
} as AppConfig;

describeWhen(enabled, SKIP_REASONS.postgres)(
  'message-level labels: PostgreSQL import',
  () => {
    let dataSource: DataSource;
    let corpus: RagCorpusRevisionService;
    let importer: RagDatasetImportService;
    let dir: string;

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
    });

    beforeEach(async () => {
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
      corpus = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );
      const repos = ragExperienceRepositories(dataSource, CONFIG, corpus);
      importer = new RagDatasetImportService(
        dataSource,
        repos.write,
        repos.promotion,
        corpus,
        CONFIG,
      );
      dir = await mkdtemp(join(tmpdir(), 'rag-pg-message-level-'));
      await writeVerifiedE2eDataset(dir, { verifyNegative: true });
    });

    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    async function experienceOf(datasetRowId: string) {
      const experience = await dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ datasetRowId });
      const run = await dataSource
        .getRepository(MessageUnderstandingRun)
        .findOneByOrFail({ id: experience.messageUnderstandingRunId });
      return { experience, run };
    }

    async function counts() {
      return {
        experiences: await dataSource.getRepository(RagExperience).count(),
        runs: await dataSource.getRepository(MessageUnderstandingRun).count(),
        raws: await dataSource.getRepository(RawMessage).count(),
        verified: await dataSource
          .getRepository(RagExperience)
          .countBy({ qualityStatus: RagQualityStatus.VERIFIED }),
        revision: await corpus.currentRevision(),
      };
    }

    it('stores the explicit label on a new experience and its understanding run', async () => {
      await importer.importFromDirectory({ datasetDir: dir });
      const { experience, run } = await experienceOf(E2E_IDS.c1);
      expect(experience.qualityStatus).toBe(RagQualityStatus.VERIFIED);
      expect(experience.messageDecision).toBe(MessageDecision.ACTIONABLE);
      expect(experience.messageClass).toBe(MessageClass.THREAT);
      expect(run.messageDecision).toBe(MessageDecision.ACTIONABLE);
      expect(run.messageClass).toBe(MessageClass.THREAT);
      expect(run.decisionConfidence).toBeCloseTo(0.9);
    });

    it('stores a VERIFIED NON_ACTIONABLE negative with no claims and an explicit class', async () => {
      await importer.importFromDirectory({ datasetDir: dir });
      const { experience, run } = await experienceOf(E2E_IDS.ambigParent);
      expect(experience.qualityStatus).toBe(RagQualityStatus.VERIFIED);
      expect(experience.resolvedClaims).toEqual([]);
      expect(experience.messageDecision).toBe(MessageDecision.NON_ACTIONABLE);
      expect(experience.messageClass).toBe(MessageClass.OTHER);
      expect(run.messageDecision).toBe(MessageDecision.NON_ACTIONABLE);
      expect(run.messageClass).toBe(MessageClass.OTHER);
    });

    it('fills an imported experience whose label is null on an idempotent reimport', async () => {
      const first = await importer.importFromDirectory({ datasetDir: dir });
      const { experience, run } = await experienceOf(E2E_IDS.ambigParent);
      // An imported row without message-level labels.
      await dataSource.getRepository(RagExperience).update(experience.id, {
        messageDecision: null,
        messageClass: null,
      });
      await dataSource.getRepository(MessageUnderstandingRun).update(run.id, {
        messageDecision: MessageDecision.UNRESOLVED,
        messageClass: MessageClass.UNCERTAIN,
        decisionConfidence: 0,
      });
      const before = await counts();
      const second = await importer.importFromDirectory({ datasetDir: dir });
      expect(second.created).toBe(0);
      expect(second.reused).toBe(first.created);
      expect(second.promoted).toBe(0);
      const after = await experienceOf(E2E_IDS.ambigParent);
      expect(after.experience.id).toBe(experience.id);
      expect(after.experience.messageDecision).toBe(
        MessageDecision.NON_ACTIONABLE,
      );
      expect(after.experience.messageClass).toBe(MessageClass.OTHER);
      expect(after.run.messageDecision).toBe(MessageDecision.NON_ACTIONABLE);
      expect(after.run.messageClass).toBe(MessageClass.OTHER);
      expect(await corpus.currentRevision()).toBe(before.revision + 1);
      // Nothing left to change: a third import is a no-op.
      await importer.importFromDirectory({ datasetDir: dir });
      expect(await corpus.currentRevision()).toBe(before.revision + 1);
    });

    it.each([
      [
        'UNRESOLVED',
        E2E_IDS.ambigParent,
        { messageDecision: 'UNRESOLVED', messageClass: 'UNCERTAIN' },
        'UNRESOLVED_NOT_REVIEWABLE',
      ],
      [
        'a missing label',
        E2E_IDS.ambigParent,
        { messageDecision: null, messageClass: null },
        'MISSING_MESSAGE_DECISION',
      ],
      [
        'a contradictory ACTIONABLE label',
        E2E_IDS.c2,
        { messageDecision: 'ACTIONABLE', messageClass: 'INFO' },
        'ACTIONABLE_CLASS_CLAIMS_MISMATCH',
      ],
    ])(
      'refuses %s before promotion and import, leaving no partial batch',
      async (_name, id, fields, reason) => {
        await rewriteRowFields(dir, id, fields);
        const before = await counts();
        const error = await importer
          .importFromDirectory({ datasetDir: dir })
          .then(
            () => null,
            (caught: unknown) => caught,
          );
        expect(error).toBeInstanceOf(MessageLevelLabelError);
        expect((error as MessageLevelLabelError).violations).toEqual([
          { id, reason },
        ]);
        // The other rows are valid, yet nothing of the batch was written.
        expect(await counts()).toEqual(before);
        expect(before.experiences).toBe(0);
      },
    );

    it('refuses a reimport that would break a stored batch without touching it', async () => {
      await importer.importFromDirectory({ datasetDir: dir });
      const before = await counts();
      const stored = await experienceOf(E2E_IDS.c2);
      await rewriteRowFields(dir, E2E_IDS.c2, {
        messageDecision: 'UNRESOLVED',
        messageClass: 'THREAT',
      });
      await expect(
        importer.importFromDirectory({ datasetDir: dir }),
      ).rejects.toBeInstanceOf(MessageLevelLabelError);
      expect(await counts()).toEqual(before);
      const after = await experienceOf(E2E_IDS.c2);
      expect(after.experience.messageDecision).toBe(
        stored.experience.messageDecision,
      );
      expect(after.experience.qualityStatus).toBe(RagQualityStatus.VERIFIED);
    });
  },
);
