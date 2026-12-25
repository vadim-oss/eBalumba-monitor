/**
 * `GET /insights/pipeline` aggregation on real PostgreSQL: runs recorded by
 * `MessageUnderstandingService` across two hourly buckets, read back by
 * `PipelineInsightsService`. Skipped unless POSTGRES_INTEGRATION_TEST=true.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../../test/pg-integration-schema';
import type { AppConfig } from '../../common/config/app-config.service';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../../common/config/integration-test-env';
import {
  MessageDecision,
  ProcessingPath,
  ProcessingStatus,
  ResolutionMethod,
  SourceType,
  UnderstandingRunStatus,
} from '../../common/enums';
import { describeWhen } from '../../common/testing/describe-when';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { MessageUnderstandingService } from '../../processing/message-understanding.service';
import { ProcessingState } from '../../processing/state/processing-state';
import { Source } from '../../source/entities/source.entity';
import { PipelineInsightsService } from './pipeline-insights.service';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_pipeline_insights';

interface SeededRun {
  /** UTC wall time stored in `created_at`. */
  at: string;
  method: ResolutionMethod;
  decision?: MessageDecision;
  status?: UnderstandingRunStatus;
  contract?: boolean;
  durationMs?: number;
  llm?: Partial<
    Pick<
      ProcessingState['llm'],
      | 'calls'
      | 'cacheHits'
      | 'fallbackUses'
      | 'budgetWaits'
      | 'budgetWaitMs'
      | 'batchSize'
    >
  >;
  nodes?: Record<string, number>;
}

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'PipelineInsightsService on PostgreSQL',
  () => {
    let dataSource: DataSource;
    let runs: MessageUnderstandingService;
    let insights: PipelineInsightsService;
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
        entities: [Source, RawMessage, MessageUnderstandingRun],
        synchronize: false,
      });
      await dataSource.initialize();
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
      runs = new MessageUnderstandingService(
        dataSource.getRepository(MessageUnderstandingRun),
        {
          ai: { provider: () => 'gemini', model: () => 'flash' },
        } as unknown as AppConfig,
        dataSource,
      );
      insights = new PipelineInsightsService(dataSource);
      source = await dataSource.getRepository(Source).save(
        dataSource.getRepository(Source).create({
          name: 'Northfield Watch',
          type: SourceType.DATASET,
          externalId: `northfield-watch-${randomUUID()}`,
          enabled: true,
          trustWeight: 0.5,
        }),
      );
      for (const run of SEEDED_RUNS) {
        await seed(run);
      }
      await seedCorpusRow('2026-10-06 10:30:00');
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    async function rawMessage(): Promise<RawMessage> {
      const repo = dataSource.getRepository(RawMessage);
      return repo.save(
        repo.create({
          sourceId: source.id,
          externalMessageId: `ext-${randomUUID()}`,
          text: 'Tornado spotted near Riverton',
          publishedAt: new Date('2026-10-06T10:00:00.000Z'),
          receivedAt: new Date('2026-10-06T10:00:01.000Z'),
          processingStatus: ProcessingStatus.PROCESSED,
        }),
      );
    }

    async function seed(run: SeededRun): Promise<void> {
      const state = new ProcessingState(await rawMessage());
      state.decision.resolutionMethod = run.method;
      state.decision.messageDecision =
        run.decision ?? MessageDecision.ACTIONABLE;
      state.contract.matched = run.contract === true;
      state.decision.deterministicFinalizationEligible = run.contract === true;
      Object.assign(state.llm, run.llm ?? {});
      for (const [node, ms] of Object.entries(run.nodes ?? {})) {
        state.timing.nodeDurations.push({ node, ms });
      }
      const recorded = await runs.recordFromState(state, {
        status: run.status ?? UnderstandingRunStatus.COMPLETED,
        durationMs: run.durationMs ?? 10,
      });
      await dataSource.query(
        `UPDATE "${SCHEMA}".message_understanding_runs SET created_at = $1 WHERE id = $2`,
        [run.at, recorded.id],
      );
    }

    async function seedCorpusRow(at: string): Promise<void> {
      const raw = await rawMessage();
      const repo = dataSource.getRepository(MessageUnderstandingRun);
      const row = await repo.save(
        repo.create({
          rawMessageId: raw.id,
          status: UnderstandingRunStatus.COMPLETED,
          processingPath: ProcessingPath.DETERMINISTIC,
          pipelineVersion: 'corpus',
          schemaVersion: '7',
          currentMessageSnapshot: { datasetRowId: 'row-1' },
          messageDecision: MessageDecision.ACTIONABLE,
        }),
      );
      await dataSource.query(
        `UPDATE "${SCHEMA}".message_understanding_runs SET created_at = $1 WHERE id = $2`,
        [at, row.id],
      );
    }

    it('counts resolutions per hour from the stored runs, corpus rows apart', async () => {
      const result = await insights.forRange({
        period: 'hour',
        from: '2026-10-06T10:00:00Z',
        to: '2026-10-06T12:00:00Z',
      });

      expect(result.buckets.map((bucket) => bucket.start)).toEqual([
        '2026-10-06T10:00:00.000Z',
        '2026-10-06T11:00:00.000Z',
      ]);
      const [ten, eleven] = result.buckets;
      expect(ten.resolutions).toEqual({
        DETERMINISTIC: 1,
        CONTRACT: 1,
        LOCAL_RAG: 0,
        LLM: 1,
        AGENT: 0,
        UNRESOLVED: 1,
      });
      expect(ten.messages).toBe(4);
      expect(eleven.resolutions).toEqual({
        DETERMINISTIC: 1,
        CONTRACT: 0,
        LOCAL_RAG: 1,
        LLM: 0,
        AGENT: 1,
        UNRESOLVED: 1,
      });
      expect(result.totals.messages).toBe(8);
    });

    it('sums LLM requests and derives calls per message per bucket', async () => {
      const result = await insights.forRange({
        period: 'hour',
        from: '2026-10-06T10:00:00Z',
        to: '2026-10-06T12:00:00Z',
      });
      const [ten, eleven] = result.buckets;

      expect(ten.llm).toEqual({
        calls: 1,
        callsPerMessage: 0.25,
        cacheHits: 1,
        fallbackUses: 0,
        budgetWaits: 1,
        budgetWaitMs: 500,
        averageBatchSize: 2,
      });
      expect(eleven.llm).toMatchObject({
        calls: 3,
        callsPerMessage: 0.75,
        fallbackUses: 1,
        averageBatchSize: null,
      });
      expect(result.llmCallsPerMessage).toEqual([
        { start: '2026-10-06T10:00:00.000Z', value: 0.25 },
        { start: '2026-10-06T11:00:00.000Z', value: 0.75 },
      ]);
      expect(ten.averageRunDurationMs).toBe(25);
    });

    it('averages node durations over the runs that visited each node', async () => {
      const result = await insights.forRange({
        period: 'hour',
        from: '2026-10-06T10:00:00Z',
        to: '2026-10-06T12:00:00Z',
      });

      expect(result.buckets[0].averageNodeDurationsMs).toEqual({
        normalize: 0.5,
        llmClaimLinking: 1200,
      });
      expect(result.totals.averageNodeDurationsMs).toEqual({
        normalize: 0.6,
        localRag: 30,
        llmClaimLinking: 1200,
      });
    });

    it('folds the same runs into one daily bucket and honours the range bounds', async () => {
      const daily = await insights.forRange({
        period: 'day',
        from: '2026-10-06T00:00:00Z',
        to: '2026-10-07T00:00:00Z',
      });
      const narrow = await insights.forRange({
        period: 'hour',
        from: '2026-10-06T10:20:15Z',
        to: '2026-10-06T10:30:00Z',
      });

      expect(daily.buckets).toHaveLength(1);
      expect(daily.totals.messages).toBe(10);
      expect(daily.totals.resolutions.DETERMINISTIC).toBe(4);
      expect(narrow.totals.messages).toBe(1);
      expect(narrow.totals.resolutions.UNRESOLVED).toBe(1);
    });
  },
);

/**
 * Hour 10: deterministic, contract, LLM and unresolved; hour
 * 11: Local RAG, agent, a failed LLM run, a non-actionable keyword decision.
 * One run just before 10:00 and one at 12:00 fall outside the hourly range.
 */
const SEEDED_RUNS: SeededRun[] = [
  {
    at: '2026-10-06 10:05:00',
    method: ResolutionMethod.DETERMINISTIC,
    durationMs: 20,
    nodes: { normalize: 0.4 },
  },
  {
    at: '2026-10-06 10:10:00',
    method: ResolutionMethod.RULE,
    contract: true,
    durationMs: 10,
    nodes: { normalize: 0.6 },
  },
  {
    at: '2026-10-06 10:20:00',
    method: ResolutionMethod.LLM,
    durationMs: 60,
    llm: { calls: 1, cacheHits: 1, budgetWaits: 1, budgetWaitMs: 500 },
    nodes: { llmClaimLinking: 1200 },
  },
  {
    at: '2026-10-06 10:20:30',
    method: ResolutionMethod.LLM,
    llm: { batchSize: 2 },
    decision: MessageDecision.UNRESOLVED,
    durationMs: 10,
  },
  {
    at: '2026-10-06 11:00:00',
    method: ResolutionMethod.LOCAL_RAG,
    decision: MessageDecision.NON_ACTIONABLE,
    nodes: { normalize: 0.8, localRag: 30 },
  },
  {
    at: '2026-10-06 11:10:00',
    method: ResolutionMethod.AGENT,
    llm: { calls: 2 },
  },
  {
    at: '2026-10-06 11:20:00',
    method: ResolutionMethod.LLM,
    status: UnderstandingRunStatus.FAILED,
    llm: { calls: 1, fallbackUses: 1 },
  },
  {
    at: '2026-10-06 11:30:00',
    method: ResolutionMethod.RULE,
    decision: MessageDecision.NON_ACTIONABLE,
  },
  {
    at: '2026-10-06 09:59:59',
    method: ResolutionMethod.DETERMINISTIC,
  },
  {
    at: '2026-10-06 12:00:00',
    method: ResolutionMethod.DETERMINISTIC,
  },
];
