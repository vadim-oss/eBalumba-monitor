/**
 * Real PostgreSQL check of the labeled corpus: a small labeled file is
 * bootstrapped into VERIFIED and GOLDEN_HOLDOUT experiences over the seeded
 * Arcadia regions, re-runs are idempotent, changed and removed rows are
 * retracted, an invalid file writes nothing, and the golden evaluation finds
 * the train rows through pgvector. Embeddings are a deterministic
 * bag-of-words stand-in, so no model is downloaded. Skipped unless
 * POSTGRES_INTEGRATION_TEST=true; runs only in its own it_* schema.
 */
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  assertPgIntegrationExtensions,
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../../test/pg-integration-schema';
import { bagOfWordsEmbeddingProvider } from '../../ai/testing/bag-of-words-embedding';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../../common/config/integration-test-env';
import { RagQualityStatus, SourceType } from '../../common/enums';
import { describeWhen } from '../../common/testing/describe-when';
import { parseRegionGeoSeed } from '../../database/seed/parsers/region-geo.parser';
import { loadRegionSeedFeatures } from '../../database/seed/region-geo-seed.loader';
import { RegionGeoSeedWriter } from '../../database/seed/region-geo-seed.writer';
import { Region } from '../../geo/entities/region.entity';
import { seededLocationAliasIndexService } from '../../geo/testing/seeded-location-alias-index.fixture';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { Source } from '../../source/entities/source.entity';
import { RagCorpusState } from '../entities/rag-corpus-state.entity';
import { RagExperience } from '../entities/rag-experience.entity';
import { RagShadowEvaluation } from '../entities/rag-shadow-evaluation.entity';
import { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { RagExperienceCaptureService } from '../rag-experience-capture.service';
import { RagLocalResolutionService } from '../rag-local-resolution.service';
import { RagShadowEvaluationService } from '../rag-shadow-evaluation.service';
import { RagShadowMetricsService } from '../rag-shadow-metrics.service';
import { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import { ragExperienceRepositories } from '../testing/rag-experience-repositories.fixture';
import {
  CorpusBootstrapService,
  CorpusValidationError,
} from './corpus-bootstrap.service';
import { CorpusGoldenEvaluator } from './corpus-golden-eval';
import { expectedCorpusSplits } from './corpus-split';
import { defaultAppConfig } from './testing/seeded-corpus-context';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_corpus_bootstrap';
const VERSION = 'it-corpus';

const PLACES: Array<[string, string]> = [
  ['Riverton', 'RIVERTON'],
  ['Birchwood', 'BIRCHWOOD'],
  ['Frostvale', 'FROSTVALE'],
  ['Mirrorlake', 'MIRRORLAKE'],
  ['Heronsgate', 'HERONSGATE'],
  ['Willowbank', 'WILLOWBANK'],
  ['Ashford', 'ASHFORD'],
  ['Shorewood', 'SHOREWOOD'],
];

/** Deterministic bag-of-words vectors: equal texts embed equally. */
const embeddings = bagOfWordsEmbeddingProvider;

function labeledRows(
  places: Array<[string, string]>,
  text = (name: string) => `Tornado spotted near ${name}`,
): Array<Record<string, unknown>> {
  const rows = places.map(([name, code], index) => ({
    id: `it-${code.toLowerCase()}`,
    sourceExternalId: 'northfield-watch',
    text: text(name),
    publishedAt: new Date(Date.UTC(2026, 8, 1, 6, index)).toISOString(),
    replyTo: null,
    label: {
      messageDecision: 'ACTIONABLE',
      messageClass: 'THREAT',
      claims: [
        {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_TORNADO',
          region: code,
          mention: name.toLowerCase(),
        },
      ],
    },
    cluster: `it-${code.toLowerCase()}`,
  }));
  const splits = expectedCorpusSplits(
    rows.map((row) => ({ ...row, split: 'TRAIN' as const })),
  );
  return rows.map((row) => ({ ...row, split: splits.get(row.id) }));
}

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'labeled corpus bootstrap (PostgreSQL)',
  () => {
    let dataSource: DataSource;
    let dir: string;
    let bootstrap: CorpusBootstrapService;
    let evaluator: CorpusGoldenEvaluator;
    let corpus: RagCorpusRevisionService;

    async function bootstrapRows(
      rows: Array<Record<string, unknown>>,
    ): ReturnType<CorpusBootstrapService['bootstrap']> {
      const file = join(dir, 'labeled.jsonl');
      await writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n'));
      return bootstrap.bootstrap({ file, datasetVersion: VERSION });
    }

    function activeExperiences(): Promise<RagExperience[]> {
      return dataSource.getRepository(RagExperience).find({
        where: { datasetVersion: VERSION },
        order: { datasetRowId: 'ASC', createdAt: 'ASC' },
      });
    }

    beforeAll(async () => {
      Logger.overrideLogger(false);
      dir = await mkdtemp(join(tmpdir(), 'corpus-bootstrap-'));
      dataSource = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        schema: SCHEMA,
        entities: [
          Region,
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

      await new RegionGeoSeedWriter(dataSource.getRepository(Region)).write(
        parseRegionGeoSeed(loadRegionSeedFeatures()!),
      );
      const regions = await dataSource.getRepository(Region).find();
      const idOf = (code: string): string => {
        const region = regions.find((item) => item.code === code);
        if (!region) {
          throw new Error(`region ${code} was not seeded`);
        }
        return region.id;
      };
      await dataSource.getRepository(Source).insert({
        name: 'Northfield Watch',
        type: SourceType.HTTP_API,
        externalId: 'northfield-watch',
        enabled: true,
        trustWeight: 0.6,
        defaultRegionId: idOf('NORTHFIELD'),
        isOfficial: false,
        signatures: [],
      });

      const appConfig = defaultAppConfig();
      const canonicalizer = new RagTextCanonicalizer();
      corpus = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );
      const repos = ragExperienceRepositories(dataSource, appConfig, corpus);
      const runs = dataSource.getRepository(MessageUnderstandingRun);
      const capture = new RagExperienceCaptureService(
        runs,
        repos.query,
        repos.write,
        embeddings,
        appConfig,
        canonicalizer,
        dataSource.getRepository(RawMessage),
      );
      bootstrap = new CorpusBootstrapService(
        dataSource,
        seededLocationAliasIndexService(idOf),
        appConfig,
        canonicalizer,
        capture,
        repos.write,
        repos.promotion,
      );
      const local = new RagLocalResolutionService(
        repos.query,
        canonicalizer,
        corpus,
        embeddings,
        appConfig,
      );
      const shadow = new RagShadowEvaluationService(
        runs,
        dataSource.getRepository(RagShadowEvaluation),
        repos.query,
        new RagShadowMetricsService(),
        local,
        embeddings,
        appConfig,
      );
      evaluator = new CorpusGoldenEvaluator(
        dataSource,
        shadow,
        local,
        corpus,
        appConfig,
      );
    });

    afterAll(async () => {
      Logger.overrideLogger(['error', 'warn']);
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('refuses a file with an invalid row and writes nothing', async () => {
      const rows = labeledRows(PLACES);
      const bad = {
        ...rows[0],
        label: {
          messageDecision: 'ACTIONABLE',
          messageClass: 'THREAT',
          claims: [
            {
              kind: 'THREAT',
              action: 'START',
              threatType: 'STORM_TORNADO',
              region: 'BIRCHWOOD',
              mention: 'birchwood',
            },
          ],
        },
      };

      await expect(
        bootstrapRows([bad, ...rows.slice(1)]),
      ).rejects.toBeInstanceOf(CorpusValidationError);

      expect(await dataSource.getRepository(RawMessage).count()).toBe(0);
      expect(await dataSource.getRepository(Source).count()).toBe(1);
      expect(await activeExperiences()).toEqual([]);
    });

    it('stores TRAIN rows VERIFIED and holds the golden rows out', async () => {
      const rows = labeledRows(PLACES);
      const golden = rows.filter((row) => row.split === 'GOLDEN_HOLDOUT');
      expect(golden.length).toBeGreaterThan(0);
      expect(rows.length - golden.length).toBeGreaterThanOrEqual(3);

      const report = await bootstrapRows(rows);

      expect(report).toMatchObject({
        rows: rows.length,
        golden: golden.length,
        inserted: rows.length,
        unchanged: 0,
        promoted: rows.length - golden.length,
      });
      const stored = await activeExperiences();
      expect(stored).toHaveLength(rows.length);
      for (const experience of stored) {
        const isGolden = golden.some(
          (row) => row.id === experience.datasetRowId,
        );
        expect(experience.qualityStatus).toBe(
          isGolden ? RagQualityStatus.CANDIDATE : RagQualityStatus.VERIFIED,
        );
        expect(experience.datasetSplit).toBe(
          isGolden ? 'GOLDEN_HOLDOUT' : 'VERIFIED_CORPUS',
        );
        expect(experience.canonicalText).toBe(
          'tornado spotted near COMMUNITY_1_1',
        );
      }
    });

    it('leaves an unchanged file alone on a re-run', async () => {
      const revision = await corpus.currentRevision();

      const report = await bootstrapRows(labeledRows(PLACES));

      expect(report).toMatchObject({
        inserted: 0,
        updated: 0,
        unchanged: PLACES.length,
        retracted: 0,
        promoted: 0,
        corpusRevision: revision,
      });
    });

    it('evaluates the holdout against the corpus through pgvector', async () => {
      const { report, details } = await evaluator.evaluate({
        retrieval: 'vector',
      });

      const golden = labeledRows(PLACES).filter(
        (row) => row.split === 'GOLDEN_HOLDOUT',
      );
      expect(report.goldenCount).toBe(golden.length);
      expect(report.verifiedCorpusCount).toBe(PLACES.length - golden.length);
      expect(report.acceptedCount).toBe(golden.length);
      expect(report.autoResolvePrecision).toBe(1);
      expect(report.falseEndCount).toBe(0);
      expect(report.acceptance.passed).toBe(true);
      expect(details.map((detail) => detail.decision)).toEqual(
        golden.map(() => 'ACCEPTED_ACTIONABLE'),
      );
    });

    it('replaces a changed row and retracts a removed one', async () => {
      const rows = labeledRows(PLACES);
      const train = rows.filter((row) => row.split === 'TRAIN');
      const changedId = String(train[0].id);
      const removedId = String(train[1].id);
      const before = await activeExperiences();
      const next = rows
        .filter((row) => row.id !== removedId)
        .map((row) =>
          row.id === changedId
            ? { ...row, text: `${String(row.text)} right now` }
            : row,
        );

      const report = await bootstrapRows(next);

      expect(report).toMatchObject({
        inserted: 0,
        updated: 1,
        unchanged: PLACES.length - 2,
        retracted: 1,
      });
      const after = await activeExperiences();
      const oldChanged = after.find(
        (row) =>
          row.id === before.find((item) => item.datasetRowId === changedId)?.id,
      );
      expect(oldChanged?.retractedAt).not.toBeNull();
      const current = after.filter(
        (row) => row.datasetRowId === changedId && row.retractedAt == null,
      );
      expect(current).toHaveLength(1);
      expect(current[0].qualityStatus).toBe(RagQualityStatus.VERIFIED);
      expect(current[0].canonicalText).toBe(
        'tornado spotted near COMMUNITY_1_1 right now',
      );
      expect(
        after.find((row) => row.datasetRowId === removedId)?.retractedAt,
      ).not.toBeNull();
    });
  },
);
