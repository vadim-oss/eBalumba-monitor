/**
 * Shadow rows for every Local RAG decision path persist into the real
 * rag_shadow_evaluations table (NOT NULL jsonb columns included). Skipped
 * unless POSTGRES_INTEGRATION_TEST=true (npm run test:pg-integration).
 */
import { mkdtemp, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import { RagShadowGateDecision } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { Source } from '../source/entities/source.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagExperience } from './entities/rag-experience.entity';
import { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import {
  RagWorkerDeferral,
  RagWorkerStage,
} from './entities/rag-worker-deferral.entity';
import { RagWorkerDeferralRepository } from './rag-worker-deferral.repository';
import {
  ragExperienceRepositories,
  type RagExperienceRepositories,
} from './testing/rag-experience-repositories.fixture';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import { RagDatasetImportService } from './testing/dataset-import';
import {
  evaluateLocalResolution,
  type LocalResolutionQuery,
} from './local-resolution-core';
import {
  ragGateConfigFrom,
  ragGateConfigFromApp,
  ragGateConfigHash,
} from './rag-gate-config';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_EVALUATOR_VERSION,
} from './rag.constants';
import { writeVerifiedE2eDataset } from './dataset/fixtures/e2e-dataset';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  CURRENT_EXPECTED_VERSIONS,
  currentHitVersions,
} from './dataset/fixtures/integrity-rows';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_rag_shadow_paths';

const CONFIG = {
  rag: {
    topK: () => 5,
    retrievalMode: () => 'vector' as const,
    vectorAutoResolveThreshold: () => 0.95,
    minVerifiedNeighbors: () => 3,
    minSkeletonAgreement: () => 1,
    vectorAutoIgnoreThreshold: () => 0.98,
    autoIgnoreMinVerifiedNeighbors: () => 3,
    autoIgnoreMinClassAgreement: () => 1,
  },
  ai: {
    embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
    embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
    embeddingProviderName: () => 'local-transformers',
  },
} as AppConfig;

const GATE = ragGateConfigFrom({
  similarityThreshold: 0.95,
  minVerifiedNeighbors: 3,
  minSkeletonAgreement: 1,
  topK: 5,
  ignoreSimilarityThreshold: 0.98,
  ignoreMinVerifiedNeighbors: 3,
  ignoreMinClassAgreement: 1,
});

function query(overrides: Partial<LocalResolutionQuery>): LocalResolutionQuery {
  return {
    contextRepresentation: '{"current":"x","replies":[]}',
    locationPlaceholders: {},
    allowlist: {
      currentRegionIds: new Set(),
      replyItems: [],
      defaultRegionId: null,
    },
    unresolvedMentionCount: 0,
    locationMentionCount: 0,
    currentMessageText: 'x',
    currentRawMessageId: null,
    deterministicHints: [],
    mentionedModels: [],
    sourceWeight: 0.5,
    ...overrides,
  };
}

function negativeHit(id: string, sourceId: string): VerifiedExperienceHit {
  return {
    experienceId: id,
    score: 0.99,
    claimSkeleton: [],
    locationPlaceholders: {},
    resolvedClaims: [],
    processingPath: 'DETERMINISTIC',
    messageDecision: 'NON_ACTIONABLE',
    messageClass: 'SERVICE',
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId,
      qualityStatus: 'VERIFIED',
      sourceNamespace: 'tg:channel:9',
      sourceEmojiSignature: 'OTHER',
    },
  };
}

describeWhen(enabled, SKIP_REASONS.postgres)(
  'rag_shadow_evaluations: every decision path persists',
  () => {
    let dataSource: DataSource;
    let dir: string;
    let repos: RagExperienceRepositories;
    let corpus: RagCorpusRevisionService;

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
      corpus = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );
      repos = ragExperienceRepositories(dataSource, CONFIG, corpus);
      // Real understanding runs to hang the shadow rows on.
      dir = await mkdtemp(join(tmpdir(), 'rag-pg-shadow-'));
      await writeVerifiedE2eDataset(dir);
      await new RagDatasetImportService(
        dataSource,
        repos.write,
        repos.promotion,
        corpus,
        CONFIG,
      ).importFromDirectory({ datasetDir: dir });
    });

    afterAll(async () => {
      await rm(dir, { recursive: true, force: true });
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    it('saves shadow rows where the resolvers were skipped or rejected', async () => {
      const runs = await dataSource
        .getRepository(MessageUnderstandingRun)
        .find();
      const cases: Array<{
        name: string;
        decided: ReturnType<typeof evaluateLocalResolution>;
      }> = [
        {
          name: 'unresolved fragments (both resolvers skipped)',
          decided: evaluateLocalResolution({
            query: query({
              unresolvedMentionCount: 1,
              locationMentionCount: 1,
            }),
            hits: [negativeHit('a', 's1')],
            gate: GATE,
            expectedVersions: CURRENT_EXPECTED_VERSIONS,
          }),
        },
        {
          name: 'emoji scope mismatch (both resolvers skipped)',
          decided: evaluateLocalResolution({
            query: query({
              sourceEmojiScopeRequired: true,
              sourceNamespace: 'tg:channel:9',
              sourceEmojiSignature: 'SIG',
            }),
            hits: [negativeHit('a', 's1')],
            gate: GATE,
            expectedVersions: CURRENT_EXPECTED_VERSIONS,
          }),
        },
        {
          name: 'target missing (actionable skipped)',
          decided: evaluateLocalResolution({
            query: query({}),
            hits: [negativeHit('a', 's1')],
            gate: GATE,
            expectedVersions: CURRENT_EXPECTED_VERSIONS,
          }),
        },
        {
          name: 'no neighbours',
          decided: evaluateLocalResolution({
            query: query({}),
            hits: [],
            gate: GATE,
            expectedVersions: CURRENT_EXPECTED_VERSIONS,
          }),
        },
      ];
      expect(runs.length).toBeGreaterThanOrEqual(cases.length + 1);
      const evaluations = dataSource.getRepository(RagShadowEvaluation);
      const base = {
        evaluatorVersion: RAG_EVALUATOR_VERSION,
        corpusRevision: 1,
        embeddingProvider: 'local-transformers',
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
        embeddingRevision: RAG_EMBEDDING_VERSION,
        embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
        gateConfigHash: ragGateConfigHash(GATE),
        referenceClaims: [],
        exactMatch: null,
        mismatchReasons: [],
        durationMs: 1,
        queryContextRepresentation: '',
        queryContextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      };
      for (const [index, item] of cases.entries()) {
        expect(item.decided.decision).toBe(RagShadowGateDecision.REJECTED);
        expect(Array.isArray(item.decided.skeletonConsensus)).toBe(true);
        await evaluations.save(
          evaluations.create({
            ...base,
            messageUnderstandingRunId: runs[index].id,
            neighbors: item.decided.neighbors,
            skeletonConsensus: item.decided.skeletonConsensus,
            candidateClaims: item.decided.claims,
            gateDecision: item.decided.decision,
            gateReasons: item.decided.reasons,
            conflictingSkeletonMargin: item.decided.conflictingSkeletonMargin,
          }),
        );
      }
      // The service's UNAVAILABLE result carries the same empty consensus.
      await evaluations.save(
        evaluations.create({
          ...base,
          messageUnderstandingRunId: runs[cases.length].id,
          neighbors: [],
          skeletonConsensus: [],
          candidateClaims: [],
          gateDecision: RagShadowGateDecision.UNAVAILABLE,
          gateReasons: ['EMBEDDING_UNAVAILABLE'],
          conflictingSkeletonMargin: null,
        }),
      );
      expect(await evaluations.count()).toBe(cases.length + 1);
    });

    it('shadow backlog honours the batch limit and empties once every run is evaluated', async () => {
      const evaluations = dataSource.getRepository(RagShadowEvaluation);
      await evaluations.clear();
      const experienceRepo = dataSource.getRepository(RagExperience);
      const experiences = await experienceRepo.find();
      expect(experiences.length).toBeGreaterThan(2);
      // Labeled corpus rows (with a dataset row id) are never shadow-evaluated.
      expect(
        await repos.query.findRunIdsNeedingShadowEvaluation(experiences.length),
      ).toEqual([]);
      // As live captures (no dataset identity) the same rows are the backlog.
      const datasetIdentity = new Map(
        experiences.map((row) => [
          row.id,
          {
            datasetVersion: row.datasetVersion,
            sourceDumpHash: row.sourceDumpHash,
            datasetRowId: row.datasetRowId,
          },
        ]),
      );
      await experienceRepo
        .createQueryBuilder()
        .update()
        .set({ datasetVersion: null, sourceDumpHash: null, datasetRowId: null })
        .execute();
      expect(
        await repos.query.findRunIdsNeedingShadowEvaluation(2),
      ).toHaveLength(2);
      // Rows exactly as the shadow service stores them: the app gate hash.
      const corpusRevision = await corpus.currentRevision();
      for (const experience of experiences) {
        await evaluations.save(
          evaluations.create({
            messageUnderstandingRunId: experience.messageUnderstandingRunId,
            evaluatorVersion: RAG_EVALUATOR_VERSION,
            corpusRevision,
            embeddingProvider: 'local-transformers',
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingRevision: RAG_EMBEDDING_VERSION,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            gateConfigHash: ragGateConfigHash(ragGateConfigFromApp(CONFIG)),
            neighbors: [],
            skeletonConsensus: [],
            candidateClaims: [],
            gateDecision: RagShadowGateDecision.UNAVAILABLE,
            gateReasons: ['EMBEDDING_UNAVAILABLE'],
            conflictingSkeletonMargin: null,
            referenceClaims: [],
            exactMatch: null,
            mismatchReasons: [],
            durationMs: 1,
            queryContextRepresentation: '',
            queryContextRepresentationVersion:
              RAG_CONTEXT_REPRESENTATION_VERSION,
          }),
        );
      }
      expect(
        await repos.query.findRunIdsNeedingShadowEvaluation(experiences.length),
      ).toEqual([]);
      // Once per message: a corpus change does not re-queue evaluated runs.
      await corpus.bump('test');
      expect(
        await repos.query.findRunIdsNeedingShadowEvaluation(experiences.length),
      ).toEqual([]);
      // A run deferred to a later time is left out of the batch; a capture
      // deferral of the same run does not hold back its shadow evaluation.
      const [first] = experiences;
      const missing = first.messageUnderstandingRunId;
      await evaluations.delete({ messageUnderstandingRunId: missing });
      expect(await repos.query.findRunIdsNeedingShadowEvaluation(5)).toEqual([
        missing,
      ]);
      const deferrals = new RagWorkerDeferralRepository(dataSource);
      await deferrals.defer(RagWorkerStage.CAPTURE, missing, 60_000);
      expect(await repos.query.findRunIdsNeedingShadowEvaluation(5)).toEqual([
        missing,
      ]);
      await deferrals.defer(RagWorkerStage.SHADOW, missing, 60_000);
      expect(await repos.query.findRunIdsNeedingShadowEvaluation(5)).toEqual(
        [],
      );
      await deferrals.defer(RagWorkerStage.SHADOW, missing, -1);
      expect(await repos.query.findRunIdsNeedingShadowEvaluation(5)).toEqual([
        missing,
      ]);
      await dataSource.getRepository(RagWorkerDeferral).clear();
      for (const [id, identity] of datasetIdentity) {
        await experienceRepo.update({ id }, identity);
      }
    });

    it('capture backlog honours the limit, skips runs without text and deferred runs', async () => {
      const experienceRepo = dataSource.getRepository(RagExperience);
      const runRepo = dataSource.getRepository(MessageUnderstandingRun);
      const picked = await experienceRepo.find({
        order: { createdAt: 'ASC' },
        take: 3,
      });
      expect(picked).toHaveLength(3);
      const [withText, other, withoutText] = picked.map(
        (row) => row.messageUnderstandingRunId,
      );
      await experienceRepo.delete(picked.map((row) => row.id));
      const emptyRun = await runRepo.findOneByOrFail({ id: withoutText });
      await runRepo.update(
        { id: emptyRun.id },
        {
          currentMessageSnapshot: {
            ...(emptyRun.currentMessageSnapshot as Record<string, unknown>),
            normalizedText: '',
            text: '',
          },
        },
      );
      const all = await repos.query.findCompletedRunIdsWithoutExperience(1000);
      expect(all).toEqual(expect.arrayContaining([withText, other]));
      expect(all).not.toContain(withoutText);
      expect(
        await repos.query.findCompletedRunIdsWithoutExperience(1),
      ).toHaveLength(1);
      await new RagWorkerDeferralRepository(dataSource).defer(
        RagWorkerStage.CAPTURE,
        withText,
        60_000,
      );
      const deferred =
        await repos.query.findCompletedRunIdsWithoutExperience(1000);
      expect(deferred).toContain(other);
      expect(deferred).not.toContain(withText);
    });
  },
);
