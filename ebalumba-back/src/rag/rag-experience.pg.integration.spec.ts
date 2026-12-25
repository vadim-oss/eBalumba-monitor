/**
 * Real PostgreSQL + pgvector checks. Skipped unless POSTGRES_INTEGRATION_TEST=true.
 *
 *   npm run test:pg-integration -- --testPathPatterns=rag-experience.pg
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  ClaimLocationSource,
  MessageClass,
  MessageDecision,
  ProcessingPath,
  ProcessingStatus,
  RagQualityStatus,
  RagShadowGateDecision,
  SourceType,
  UnderstandingRunStatus,
} from '../common/enums';
import {
  evaluateLocalResolution,
  type LocalResolutionQuery,
} from './local-resolution-core';
import { ragGateConfigFrom } from './rag-gate-config';
import { RagIntegrityViolationError } from './verified-promotion-policy';
import {
  CURRENT_EXPECTED_VERSIONS,
  corruptedIntegrityRepresentation,
  validIntegrityRepresentation,
  warningIntegrityRepresentation,
} from './dataset/fixtures/integrity-rows';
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
import { RagDatasetImportService } from './testing/dataset-import';
import { l2Normalize } from '../ai/embeddings/embedding-vector';
import { completeFixtureRows } from './dataset/fixtures/dataset-test-utils';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_OPENAI_EMBEDDING_MODEL,
  EMBEDDING_PROVIDER_NAMES,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from './rag.constants';
import { PROCESSING_PIPELINE_VERSION } from '../processing/pipeline-version';
import { communityPlaceholderMeta } from './dataset/fixtures/integrity-rows';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_rag_experiences';

function unit(seed: number): number[] {
  const vector = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  vector[0] = seed;
  vector[1] = 1;
  return l2Normalize(vector);
}

describeWhen(enabled, SKIP_REASONS.postgres)('pgvector RagExperience', () => {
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
    const corpusService = new RagCorpusRevisionService(
      dataSource.getRepository(RagCorpusState),
    );
    corpus = corpusService;
    repos = ragExperienceRepositories(
      dataSource,
      {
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
      } as AppConfig,
      corpusService,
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
      `TRUNCATE TABLE "${SCHEMA}".rag_shadow_evaluations, "${SCHEMA}".rag_experiences, "${SCHEMA}".message_understanding_runs, "${SCHEMA}".raw_messages, "${SCHEMA}".sources, "${SCHEMA}".rag_corpus_state RESTART IDENTITY CASCADE`,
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

  it('has postgis and vector extensions at once', async () => {
    expect(await repos.schema.healthCheck()).toBe(true);
  });

  it('saves one experience per understanding run and ignores a second insert', async () => {
    const { run } = await seedRun();
    const first = await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(run, unit(1), [], source.id),
    );
    const second = await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(run, unit(2), [{ kind: 'INFO' }], source.id),
    );
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    const count = await dataSource.getRepository(RagExperience).count();
    expect(count).toBe(1);
  });

  it('search returns only current VERIFIED experiences in cosine order', async () => {
    const near = await seedRun('near');
    const far = await seedRun('far');
    const candidate = await seedRun('cand');
    const rejected = await seedRun('rej');
    const superseded = await seedRun('old');
    const skipped = await seedRun('skip', ProcessingStatus.SKIPPED);

    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(near.run, unit(1), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(far.run, unit(8), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(candidate.run, unit(1.05), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(rejected.run, unit(1.02), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(superseded.run, unit(1.01), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(skipped.run, unit(1.03), [], source.id),
    );

    const nearExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({
        messageUnderstandingRunId: near.run.id,
      });
    const farExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({
        messageUnderstandingRunId: far.run.id,
      });
    await repos.quality.markVerified(nearExp.id);
    await repos.quality.markVerified(farExp.id);
    await repos.quality.markRejected(
      (
        await dataSource.getRepository(RagExperience).findOneByOrFail({
          messageUnderstandingRunId: rejected.run.id,
        })
      ).id,
    );
    superseded.run.supersededAt = new Date();
    await dataSource
      .getRepository(MessageUnderstandingRun)
      .save(superseded.run);
    await repos.quality.markVerified(
      (
        await dataSource.getRepository(RagExperience).findOneByOrFail({
          messageUnderstandingRunId: superseded.run.id,
        })
      ).id,
    );
    await repos.quality.markVerified(
      (
        await dataSource.getRepository(RagExperience).findOneByOrFail({
          messageUnderstandingRunId: skipped.run.id,
        })
      ).id,
    );

    const hits = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 10,
    });
    expect(hits.map((hit) => hit.experienceId)).toEqual([
      nearExp.id,
      farExp.id,
    ]);
    expect(hits[0]?.score).toBeGreaterThan(hits[1]?.score ?? 0);
  });

  it('excludes verified rows with incompatible model or schema versions', async () => {
    const compatible = await seedRun('ok');
    const stale = await seedRun('stale');
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(compatible.run, unit(1), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(stale.run, unit(1.01), [], source.id, {
        skeletonVersion: 'outdated-1',
      }),
    );
    const compatibleExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: compatible.run.id });
    const staleExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: stale.run.id });
    await repos.quality.markVerified(compatibleExp.id);
    // Promotion refuses incompatible versions; a row that reached VERIFIED
    // without the gate (direct SQL) must still be excluded by retrieval.
    await expect(repos.quality.markVerified(staleExp.id)).rejects.toMatchObject(
      {
        rejected: [
          expect.objectContaining({ fatalReasons: ['INCOMPATIBLE_VERSIONS'] }),
        ],
      },
    );
    await verifyBypassingGate(staleExp.id);
    const hits = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 10,
    });
    expect(hits.map((hit) => hit.experienceId)).toEqual([compatibleExp.id]);
    expect(
      await dataSource.getRepository(RagExperience).count({
        where: { qualityStatus: RagQualityStatus.VERIFIED },
      }),
    ).toBe(2);
    const outdatedRepresentation = await seedRun('outdated-repr');
    await repos.write.saveCandidateFromUnderstandingRun({
      ...insertOf(outdatedRepresentation.run, unit(1), [], source.id),
      contextRepresentationVersion: '1',
    });
    const outdatedExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({
        messageUnderstandingRunId: outdatedRepresentation.run.id,
      });
    await expect(
      repos.quality.markVerified(outdatedExp.id),
    ).rejects.toBeInstanceOf(RagIntegrityViolationError);
    await verifyBypassingGate(outdatedExp.id);
    const afterBypass = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 10,
    });
    expect(afterBypass.map((hit) => hit.experienceId)).not.toContain(
      outdatedExp.id,
    );
  });

  it('never returns a row embedded by another provider or model', async () => {
    const local = await seedRun('provider-local');
    const otherProvider = await seedRun('provider-openai-same-model');
    const otherCorpus = await seedRun('provider-openai');
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(local.run, unit(1.05), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(otherProvider.run, unit(1), [], source.id, {
        embeddingProvider: EMBEDDING_PROVIDER_NAMES.openai,
      }),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(otherCorpus.run, unit(1), [], source.id, {
        embeddingProvider: EMBEDDING_PROVIDER_NAMES.openai,
        embeddingModel: DEFAULT_OPENAI_EMBEDDING_MODEL,
      }),
    );
    const experienceOf = (run: MessageUnderstandingRun) =>
      dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ messageUnderstandingRunId: run.id });
    const localExp = await experienceOf(local.run);
    const otherProviderExp = await experienceOf(otherProvider.run);
    const otherCorpusExp = await experienceOf(otherCorpus.run);
    await repos.quality.markVerified(localExp.id);
    await verifyBypassingGate(otherProviderExp.id);
    await verifyBypassingGate(otherCorpusExp.id);

    const localHits = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 10,
    });
    expect(localHits.map((hit) => hit.experienceId)).toEqual([localExp.id]);

    const openAiQuery = ragExperienceRepositories(
      dataSource,
      {
        rag: { topK: () => 5 },
        ai: {
          embeddingModel: () => DEFAULT_OPENAI_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
          embeddingProviderName: () => EMBEDDING_PROVIDER_NAMES.openai,
        },
      } as AppConfig,
      corpus,
    ).query;
    const openAiHits = await openAiQuery.searchVerifiedExperience({
      embedding: unit(1),
      topK: 10,
    });
    expect(openAiHits.map((hit) => hit.experienceId)).toEqual([
      otherCorpusExp.id,
    ]);
  });

  it('applies emoji scope before LIMIT and leaves unscoped ranking unchanged', async () => {
    const namespace = 'tg:channel:1';
    const other = 'tg:channel:200';
    const signature = 'CURRENT|[SRC_EMOJI_same]';
    const otherSignature = 'CURRENT|[SRC_EMOJI_other]';
    const closer = await Promise.all(
      [1, 1.02, 1.04].map(async (seed, index) => {
        const seeded = await seedRun(`cross-${index}`);
        await repos.write.saveCandidateFromUnderstandingRun({
          ...insertOf(seeded.run, unit(seed), [], source.id),
          sourceNamespace: other,
          sourceEmojiSignature: otherSignature,
        });
        const exp = await dataSource
          .getRepository(RagExperience)
          .findOneByOrFail({ messageUnderstandingRunId: seeded.run.id });
        await repos.quality.markVerified(exp.id);
        return exp.id;
      }),
    );
    const same = await seedRun('same-source');
    await repos.write.saveCandidateFromUnderstandingRun({
      ...insertOf(same.run, unit(8), [], source.id),
      sourceNamespace: namespace,
      sourceEmojiSignature: signature,
    });
    const sameExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: same.run.id });
    await repos.quality.markVerified(sameExp.id);

    const unscoped = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 2,
    });
    expect(unscoped).toHaveLength(2);
    expect(unscoped.map((hit) => hit.experienceId)).not.toContain(sameExp.id);
    expect(closer.every((id) => id !== sameExp.id)).toBe(true);

    const scoped = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 2,
      sourceEmojiScopeRequired: true,
      sourceNamespace: namespace,
      sourceEmojiSignature: signature,
    });
    expect(scoped.map((hit) => hit.experienceId)).toEqual([sameExp.id]);
  });

  it('excludes GOLDEN_HOLDOUT and the current experience from retrieval', async () => {
    const live = await seedRun('live');
    const golden = await seedRun('golden');
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(live.run, unit(1), [], source.id),
    );
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(golden.run, unit(1.01), [], source.id),
    );
    const liveExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: live.run.id });
    const goldenExp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: golden.run.id });
    await dataSource.getRepository(RagExperience).update(goldenExp.id, {
      datasetSplit: 'GOLDEN_HOLDOUT',
    });
    await repos.quality.markVerified(liveExp.id);
    await repos.quality.markVerified(goldenExp.id);
    const hits = await repos.query.searchVerifiedExperience({
      embedding: unit(1),
      topK: 10,
      excludeExperienceId: liveExp.id,
      excludeMessageUnderstandingRunId: live.run.id,
    });
    expect(hits.map((hit) => hit.experienceId)).toEqual([]);
  });

  it('increments corpus revision on verify', async () => {
    const first = await corpus.currentRevision();
    const seeded = await seedRun('rev');
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(seeded.run, unit(1), [], source.id),
    );
    const exp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: seeded.run.id });
    await repos.quality.markVerified(exp.id);
    expect(await corpus.currentRevision()).toBeGreaterThan(first);
  });

  it('does not bump revision when VERIFY/REJECT is a no-op', async () => {
    const seeded = await seedRun('noop');
    await repos.write.saveCandidateFromUnderstandingRun(
      insertOf(seeded.run, unit(1), [], source.id),
    );
    const exp = await dataSource
      .getRepository(RagExperience)
      .findOneByOrFail({ messageUnderstandingRunId: seeded.run.id });
    await repos.quality.markVerified(exp.id);
    const afterVerify = await corpus.currentRevision();
    await repos.quality.markVerified(exp.id);
    expect(await corpus.currentRevision()).toBe(afterVerify);
    await repos.quality.markRejected(exp.id);
    const afterReject = await corpus.currentRevision();
    await repos.quality.markRejected(exp.id);
    expect(await corpus.currentRevision()).toBe(afterReject);
  });

  it('imports a dataset row once and promotes VERIFIED in one revision bump', async () => {
    const importer = new RagDatasetImportService(
      dataSource,
      repos.write,
      repos.promotion,
      corpus,
      {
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
      } as AppConfig,
    );
    const dir = await mkdtemp(join(tmpdir(), 'rag-imp-'));
    try {
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: 'dv1',
          sourceDumpHash: 'hash-1',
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
        join(dir, 'messages.jsonl'),
        `${JSON.stringify({
          id: 'row-a',
          sourceId: 'src-imp',
          externalMessageId: 'ext-a',
          text: 't',
          normalizedText: 't',
          canonicalText: 't',
          publishedAt: new Date().toISOString(),
          embedding: unit(1),
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          quality: 'VERIFIED',
          reviewed: true,
          split: 'VERIFIED_CORPUS',
          clusterId: 'cl-a',
          resolvedClaims: [],
        })}\n`,
        'utf8',
      );
      await completeFixtureRows(dir);
      await writeFile(
        join(dir, 'review.json'),
        JSON.stringify({ verifiedRowIds: ['row-a'], goldenRowIds: [] }),
        'utf8',
      );
      const first = await importer.importFromDirectory({
        datasetDir: dir,
      });
      const revision = await corpus.currentRevision();
      const second = await importer.importFromDirectory({
        datasetDir: dir,
      });
      expect(first.created).toBe(1);
      expect(first.promoted).toBe(1);
      expect(second.created).toBe(0);
      expect(second.reused).toBe(1);
      expect(second.promoted).toBe(0);
      expect(await corpus.currentRevision()).toBe(revision);
      expect(await dataSource.getRepository(RagExperience).count()).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  describe('retrieval integrity filter', () => {
    const GATE = ragGateConfigFrom({
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      topK: 5,
    });

    async function verified(
      label: string,
      seed: number,
      representation: Record<string, unknown>,
      bypassGate: boolean,
    ): Promise<string> {
      const { run } = await seedRun(label);
      await repos.write.saveCandidateFromUnderstandingRun({
        ...insertOf(run, unit(seed), [], source.id),
        ...representation,
        messageDecision: MessageDecision.ACTIONABLE,
        messageClass: MessageClass.THREAT,
      });
      const exp = await dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ messageUnderstandingRunId: run.id });
      if (bypassGate) {
        await verifyBypassingGate(exp.id);
      } else {
        await repos.quality.markVerified(exp.id);
      }
      return exp.id;
    }

    function queryFor(): LocalResolutionQuery {
      const text = 'Riverton wildfire';
      return {
        contextRepresentation: text,
        locationPlaceholders: {
          COMMUNITY_1_1: {
            regionId: 'community-query',
            provenance: ClaimLocationSource.CURRENT,
            ...communityPlaceholderMeta(),
            occurrences: [
              {
                mentionText: 'Riverton',
                start: 0,
                end: 8,
                provenance: ClaimLocationSource.CURRENT,
                rawMessageId: 'raw-query',
                replyDepth: null,
              },
            ],
          },
        },
        allowlist: {
          currentRegionIds: new Set(['community-query']),
          replyItems: [],
          defaultRegionId: null,
        },
        unresolvedMentionCount: 0,
        locationMentionCount: 1,
        currentMessageText: text,
        currentRawMessageId: 'raw-query',
        deterministicHints: [],
        mentionedModels: [],
        sourceWeight: 0.5,
      };
    }

    it('keeps Top-K valid neighbours from the candidate window without touching the corpus', async () => {
      // Scores descend with the seed: three corrupted ungated rows take ranks
      // 1, 3 and 5; the sixth neighbour is valid.
      const ids = [
        await verified('bad-1', 1.0, corruptedIntegrityRepresentation(), true),
        await verified('ok-1', 1.03, validIntegrityRepresentation(), false),
        await verified('bad-2', 1.06, corruptedIntegrityRepresentation(), true),
        await verified('ok-2', 1.09, validIntegrityRepresentation(), false),
        await verified('bad-3', 1.12, corruptedIntegrityRepresentation(), true),
        await verified('ok-3', 1.15, validIntegrityRepresentation(), false),
      ];
      const qualitiesBefore = await dataSource
        .getRepository(RagExperience)
        .find({ select: { id: true, qualityStatus: true, retractedAt: true } });
      const revisionBefore = await corpus.currentRevision();

      const window = await repos.query.searchVerifiedExperience({
        embedding: unit(1),
        topK: GATE.candidateLimit,
      });
      const topFive = await repos.query.searchVerifiedExperience({
        embedding: unit(1),
        topK: GATE.topK,
      });
      const decided = evaluateLocalResolution({
        query: queryFor(),
        hits: window,
        gate: GATE,
        expectedVersions: CURRENT_EXPECTED_VERSIONS,
      });
      const topFiveOnly = evaluateLocalResolution({
        query: queryFor(),
        hits: topFive,
        gate: GATE,
        expectedVersions: CURRENT_EXPECTED_VERSIONS,
      });

      expect(window.map((hit) => hit.experienceId)).toEqual(ids);
      expect(window.every((hit) => hit.versions?.skeletonVersion)).toBe(true);
      expect(decided.decision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
      expect(decided.neighbors.map((item) => item.experienceId)).toEqual([
        ids[1],
        ids[3],
        ids[5],
      ]);
      expect(decided.integrity).toEqual({
        checked: 6,
        filtered: 3,
        reasonCounts: { TARGET_PLACEHOLDER_MISSING: 3 },
        windowExhausted: false,
      });
      expect(topFiveOnly.decision).toBe(RagShadowGateDecision.REJECTED);
      expect(topFiveOnly.reasons).toContain('INSUFFICIENT_VERIFIED_NEIGHBORS');
      // Filtering never writes: qualities and the corpus revision are unchanged.
      expect(
        await dataSource.getRepository(RagExperience).find({
          select: { id: true, qualityStatus: true, retractedAt: true },
        }),
      ).toEqual(qualitiesBefore);
      expect(await corpus.currentRevision()).toBe(revisionBefore);
    });
  });

  describe('VERIFIED promotion integrity gate', () => {
    const actionable = {
      messageDecision: MessageDecision.ACTIONABLE,
      messageClass: MessageClass.THREAT,
    };

    async function candidate(
      label: string,
      representation: Record<string, unknown>,
    ): Promise<RagExperience> {
      const { run } = await seedRun(label);
      await repos.write.saveCandidateFromUnderstandingRun({
        ...insertOf(run, unit(label.length), [], source.id),
        ...representation,
        ...actionable,
      });
      return dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ messageUnderstandingRunId: run.id });
    }

    async function qualityOf(id: string) {
      const row = await dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ id });
      return { qualityStatus: row.qualityStatus, retractedAt: row.retractedAt };
    }

    it('verifies a valid experience and bumps the revision once', async () => {
      const exp = await candidate('valid', validIntegrityRepresentation());
      const before = await corpus.currentRevision();

      await repos.quality.markVerified(exp.id);

      expect((await qualityOf(exp.id)).qualityStatus).toBe(
        RagQualityStatus.VERIFIED,
      );
      expect(await corpus.currentRevision()).toBe(before + 1);
    });

    it('verifies a warning-only experience', async () => {
      const exp = await candidate('warn', warningIntegrityRepresentation());

      await repos.quality.markVerified(exp.id);

      expect((await qualityOf(exp.id)).qualityStatus).toBe(
        RagQualityStatus.VERIFIED,
      );
    });

    it('refuses a corrupted experience without writing anything', async () => {
      const exp = await candidate('bad', corruptedIntegrityRepresentation());
      const before = await corpus.currentRevision();

      await expect(repos.quality.markVerified(exp.id)).rejects.toMatchObject({
        code: 'RAG_INTEGRITY_VIOLATION',
        operation: 'dataset-import-sync',
        rejected: [
          expect.objectContaining({
            id: exp.id,
            fatalReasons: ['TARGET_PLACEHOLDER_MISSING'],
          }),
        ],
      });
      expect((await qualityOf(exp.id)).qualityStatus).toBe(
        RagQualityStatus.CANDIDATE,
      );
      expect(await corpus.currentRevision()).toBe(before);
    });

    it('never blocks moving a corrupted ungated VERIFIED row down', async () => {
      const rejected = await candidate(
        'ungated-a',
        corruptedIntegrityRepresentation(),
      );
      const retracted = await candidate(
        'ungated-b',
        corruptedIntegrityRepresentation(),
      );
      await verifyBypassingGate(rejected.id);
      await verifyBypassingGate(retracted.id);

      await repos.quality.markRejected(rejected.id);
      await repos.promotion.retract(retracted.id);

      expect((await qualityOf(rejected.id)).qualityStatus).toBe(
        RagQualityStatus.REJECTED,
      );
      const retractedQuality = await qualityOf(retracted.id);
      expect(retractedQuality.qualityStatus).toBe(RagQualityStatus.REJECTED);
      expect(retractedQuality.retractedAt).toBeInstanceOf(Date);
    });

    async function retracted(label: string): Promise<{
      exp: RagExperience;
      state: Awaited<ReturnType<typeof qualityOf>>;
    }> {
      // Valid content: only the retraction may stop the promotion.
      const exp = await candidate(label, validIntegrityRepresentation());
      await repos.promotion.retract(exp.id);
      return { exp, state: await qualityOf(exp.id) };
    }

    it('dataset sync skips and reports a retracted experience without changing it', async () => {
      const { exp, state } = await retracted('retracted-sync');
      const before = await corpus.currentRevision();

      const result = await repos.promotion.syncImportedDatasetQualities([
        {
          id: exp.id,
          qualityStatus: RagQualityStatus.VERIFIED,
          datasetSplit: null,
        },
      ]);

      expect(result).toMatchObject({
        promoted: 0,
        revision: before,
        skippedRetracted: {
          count: 1,
          reason: 'RETRACTED_NOT_REPROMOTED',
          ids: [exp.id],
        },
      });
      expect(await qualityOf(exp.id)).toEqual(state);
      expect(await corpus.currentRevision()).toBe(before);
    });

    it('dataset sync rolls back entirely when one promoted row is corrupted', async () => {
      const valid = await candidate(
        'sync-valid',
        validIntegrityRepresentation(),
      );
      const bad = await candidate(
        'sync-bad',
        corruptedIntegrityRepresentation(),
      );
      const verified = await candidate(
        'sync-verified',
        validIntegrityRepresentation(),
      );
      await repos.quality.markVerified(verified.id);
      const before = await corpus.currentRevision();

      await expect(
        repos.promotion.syncImportedDatasetQualities([
          {
            id: valid.id,
            qualityStatus: RagQualityStatus.VERIFIED,
            datasetSplit: 'VERIFIED_CORPUS',
          },
          {
            id: verified.id,
            qualityStatus: RagQualityStatus.CANDIDATE,
            datasetSplit: null,
          },
          {
            id: bad.id,
            qualityStatus: RagQualityStatus.VERIFIED,
            datasetSplit: 'VERIFIED_CORPUS',
          },
        ]),
      ).rejects.toMatchObject({
        operation: 'dataset-import-sync',
        totalRejected: 1,
      });

      expect((await qualityOf(valid.id)).qualityStatus).toBe(
        RagQualityStatus.CANDIDATE,
      );
      expect((await qualityOf(bad.id)).qualityStatus).toBe(
        RagQualityStatus.CANDIDATE,
      );
      expect((await qualityOf(verified.id)).qualityStatus).toBe(
        RagQualityStatus.VERIFIED,
      );
      const validRow = await dataSource
        .getRepository(RagExperience)
        .findOneByOrFail({ id: valid.id });
      expect(validRow.datasetSplit).toBeNull();
      expect(await corpus.currentRevision()).toBe(before);
    });

    it('captures a structurally invalid experience as CANDIDATE', async () => {
      const exp = await candidate(
        'capture-bad',
        corruptedIntegrityRepresentation(),
      );

      expect((await qualityOf(exp.id)).qualityStatus).toBe(
        RagQualityStatus.CANDIDATE,
      );
    });
  });

  /** Marks a row VERIFIED in SQL, bypassing the promotion gate (corpus edited by hand). */
  async function verifyBypassingGate(id: string): Promise<void> {
    await dataSource.query(
      `UPDATE "${SCHEMA}".rag_experiences SET quality_status = 'VERIFIED' WHERE id = $1`,
      [id],
    );
  }

  async function seedRun(
    label = 'run',
    status: ProcessingStatus = ProcessingStatus.PROCESSED,
  ): Promise<{ raw: RawMessage; run: MessageUnderstandingRun }> {
    const raw = await dataSource.getRepository(RawMessage).save(
      dataSource.getRepository(RawMessage).create({
        sourceId: source.id,
        externalMessageId: `${label}-${randomUUID()}`,
        text: 'live text should not be used',
        publishedAt: new Date(),
        receivedAt: new Date(),
        processingStatus: status,
      }),
    );
    const run = await dataSource.getRepository(MessageUnderstandingRun).save(
      dataSource.getRepository(MessageUnderstandingRun).create({
        rawMessageId: raw.id,
        status: UnderstandingRunStatus.COMPLETED,
        processingPath: ProcessingPath.DETERMINISTIC,
        pipelineVersion: PROCESSING_PIPELINE_VERSION,
        schemaVersion: '5',
        currentMessageSnapshot: {
          text: 'snapshot text',
          normalizedText: 'snapshot text',
          sourceId: source.id,
        },
        resolvedClaims: [],
      }),
    );
    return { raw, run };
  }
});

function insertOf(
  run: MessageUnderstandingRun,
  embedding: number[],
  skeleton: unknown[],
  sourceId: string,
  versions: Partial<{
    embeddingProvider: string;
    embeddingModel: string;
    embeddingDimensions: number;
    canonicalizerVersion: string;
    skeletonVersion: string;
    schemaVersion: string;
  }> = {},
) {
  return {
    messageUnderstandingRunId: run.id,
    rawMessageId: run.rawMessageId,
    sourceId,
    normalizedText: 'snapshot text',
    canonicalText: 'snapshot COMMUNITY_1_1',
    contextRepresentation: 'snapshot COMMUNITY_1_1',
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    contextHash: 'abc',
    embedding,
    locationPlaceholders: {},
    claimSkeleton: skeleton as never,
    resolvedClaims: [],
    replyContextMetadata: null,
    processingPath: ProcessingPath.DETERMINISTIC,
    embeddingProvider:
      versions.embeddingProvider ?? EMBEDDING_PROVIDER_NAMES.local,
    embeddingModel: versions.embeddingModel ?? DEFAULT_EMBEDDING_MODEL,
    embeddingDimensions:
      versions.embeddingDimensions ?? DEFAULT_EMBEDDING_DIMENSIONS,
    embeddingVersion: RAG_EMBEDDING_VERSION,
    canonicalizerVersion:
      versions.canonicalizerVersion ?? RAG_CANONICALIZER_VERSION,
    skeletonVersion: versions.skeletonVersion ?? RAG_SKELETON_VERSION,
    pipelineVersion: PROCESSING_PIPELINE_VERSION,
    schemaVersion: versions.schemaVersion ?? RAG_SCHEMA_VERSION,
  };
}
