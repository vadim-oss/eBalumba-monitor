/**
 * Real PostgreSQL check for atomic message_understanding_runs replacement.
 * Ordinary `npm test` skips this file unless POSTGRES_INTEGRATION_TEST=true.
 *
 *   npm run test:pg-integration
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  ProcessingStatus,
  RegionType,
  SourceType,
  UnderstandingRunStatus,
} from '../common/enums';
import {
  LocationResolutionStage,
  recordCurrentMentionSelection,
} from './claims/location-selection';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { Source } from '../source/entities/source.entity';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { MessageUnderstandingService } from './message-understanding.service';
import { ProcessingState } from './state/processing-state';
import { PROCESSING_PIPELINE_VERSION } from './pipeline-version';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';

const pgEnv = postgresIntegrationEnv();
const enabled = pgEnv.enabled;
const SCHEMA = 'it_understanding_runs';

interface CurrentRunRow {
  id: string;
  superseded_at: Date | null;
  superseded_by_run_id: string | null;
}

interface StoredSnapshotRow {
  pipeline_version: string;
  extraction_snapshot: { locationMentions: unknown[] };
}

describeWhen(enabled, SKIP_REASONS.postgres)(
  'MessageUnderstandingService PostgreSQL',
  () => {
    let dataSource: DataSource;
    let service: MessageUnderstandingService;
    let source: Source;
    let raw: RawMessage;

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
        dropSchema: false,
      });
      await dataSource.initialize();
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
      service = new MessageUnderstandingService(
        dataSource.getRepository(MessageUnderstandingRun),
        { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
        dataSource,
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
        `TRUNCATE TABLE "${SCHEMA}".message_understanding_runs, "${SCHEMA}".raw_messages, "${SCHEMA}".sources RESTART IDENTITY CASCADE`,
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
      raw = await dataSource.getRepository(RawMessage).save(
        dataSource.getRepository(RawMessage).create({
          sourceId: source.id,
          externalMessageId: `ext-${randomUUID()}`,
          text: 'High winds toward Port Aldin',
          publishedAt: new Date('2026-09-16T10:00:00.000Z'),
          receivedAt: new Date('2026-09-16T10:00:01.000Z'),
          processingStatus: ProcessingStatus.PENDING,
        }),
      );
    });

    async function currentRuns(): Promise<CurrentRunRow[]> {
      return dataSource.query<CurrentRunRow[]>(
        `SELECT * FROM "${SCHEMA}".message_understanding_runs WHERE superseded_at IS NULL`,
      );
    }

    it('creates a partial unique index for the current run', async () => {
      const indexes: Array<{ indexname: string; indexdef: string }> =
        await dataSource.query(
          `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND indexname = $2`,
          [SCHEMA, 'message_understanding_runs_current_raw_message_uidx'],
        );
      expect(indexes).toHaveLength(1);
      expect(indexes[0]?.indexdef.toLowerCase()).toContain('unique');
      expect(indexes[0]?.indexdef.toLowerCase()).toContain(
        'superseded_at is null',
      );
    });

    it('persists the final region and its resolution stage of an LLM-selected mention', async () => {
      const candidate = (id: string) =>
        ({
          region: { id, type: RegionType.COMMUNITY, name: 'port aldin' },
          normalizedPhrase: 'port aldin',
        }) as never;
      const state = new ProcessingState(raw);
      state.normalization.text = 'high winds toward port aldin';
      state.extraction.locationMentions = [
        {
          start: 18,
          end: 28,
          text: 'port aldin',
          normalizedPhrase: 'port aldin',
          resolvedHit: null,
          candidates: [candidate('community-a'), candidate('community-b')],
        },
      ];
      recordCurrentMentionSelection(state, {
        start: 18,
        end: 28,
        regionId: 'community-a',
        stage: LocationResolutionStage.POST_LOCAL_RAG,
      });

      const run = await service.recordFromState(state, {
        status: UnderstandingRunStatus.COMPLETED,
        durationMs: 3,
      });
      const [stored] = await dataSource.query<StoredSnapshotRow[]>(
        `SELECT pipeline_version, extraction_snapshot FROM "${SCHEMA}".message_understanding_runs WHERE id = $1`,
        [run.id],
      );

      expect(stored?.pipeline_version).toBe(PROCESSING_PIPELINE_VERSION);
      expect(stored?.extraction_snapshot.locationMentions).toEqual([
        expect.objectContaining({
          regionId: 'community-a',
          regionIds: ['community-a', 'community-b'],
          resolutionStage: LocationResolutionStage.POST_LOCAL_RAG,
        }),
      ]);
    });

    it('replaces the current run atomically and keeps a single current row', async () => {
      const state = new ProcessingState(raw);
      const first = await service.recordFromState(state, {
        status: UnderstandingRunStatus.MISSING_REPLY_CONTEXT,
        durationMs: 4,
      });
      expect(first.supersededAt).toBeNull();
      expect(await currentRuns()).toEqual([
        expect.objectContaining({ id: first.id, superseded_at: null }),
      ]);
      const secondState = new ProcessingState(raw);
      const second = await service.recordFromState(secondState, {
        status: UnderstandingRunStatus.COMPLETED,
        durationMs: 7,
      });
      const current = await currentRuns();
      expect(current).toHaveLength(1);
      expect(current[0]?.id).toBe(second.id);
      const previous = await dataSource
        .getRepository(MessageUnderstandingRun)
        .findOneByOrFail({ id: first.id });
      expect(previous.supersededAt).not.toBeNull();
      expect(previous.supersededByRunId).toBe(second.id);
      expect(second.previousRunId).toBe(first.id);
    });

    it('rolls back supersede when inserting the new run fails', async () => {
      const state = new ProcessingState(raw);
      const first = await service.recordFromState(state, {
        status: UnderstandingRunStatus.COMPLETED,
        durationMs: 3,
      });
      await dataSource.query(`
        CREATE OR REPLACE FUNCTION ${SCHEMA}.reject_followup_understanding_run()
        RETURNS trigger AS $$
        BEGIN
          IF NEW.previous_run_id IS NOT NULL THEN
            RAISE EXCEPTION 'insert failed';
          END IF;
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `);
      await dataSource.query(`
        CREATE TRIGGER reject_followup_understanding_run
        BEFORE INSERT ON ${SCHEMA}.message_understanding_runs
        FOR EACH ROW EXECUTE PROCEDURE ${SCHEMA}.reject_followup_understanding_run();
      `);
      try {
        await expect(
          service.recordFromState(new ProcessingState(raw), {
            status: UnderstandingRunStatus.COMPLETED,
            durationMs: 4,
          }),
        ).rejects.toThrow(/insert failed/);
        const current = await currentRuns();
        expect(current).toHaveLength(1);
        expect(current[0]?.id).toBe(first.id);
        expect(current[0]?.superseded_at).toBeNull();
        expect(current[0]?.superseded_by_run_id).toBeNull();
      } finally {
        await dataSource.query(
          `DROP TRIGGER IF EXISTS reject_followup_understanding_run ON ${SCHEMA}.message_understanding_runs`,
        );
        await dataSource.query(
          `DROP FUNCTION IF EXISTS ${SCHEMA}.reject_followup_understanding_run()`,
        );
      }
    });

    it('serializes two concurrent recordFromState calls into one current run', async () => {
      const firstState = new ProcessingState(raw);
      const secondState = new ProcessingState(raw);
      await Promise.all([
        service.recordFromState(firstState, {
          status: UnderstandingRunStatus.MISSING_REPLY_CONTEXT,
          durationMs: 5,
        }),
        service.recordFromState(secondState, {
          status: UnderstandingRunStatus.COMPLETED,
          durationMs: 6,
        }),
      ]);
      const current = await currentRuns();
      expect(current).toHaveLength(1);
      const linked = await dataSource
        .getRepository(MessageUnderstandingRun)
        .find({
          where: { rawMessageId: raw.id },
        });
      expect(linked).toHaveLength(2);
      const currentEntity = linked.find((row) => row.supersededAt == null);
      const previousEntity = linked.find((row) => row.supersededAt != null);
      expect(currentEntity?.previousRunId).toBe(previousEntity?.id);
      expect(previousEntity?.supersededByRunId).toBe(currentEntity?.id);
    });
  },
);
