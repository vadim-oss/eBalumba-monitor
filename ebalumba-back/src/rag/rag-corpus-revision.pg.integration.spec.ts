/**
 * Corpus revision singleton on real PostgreSQL. Skipped unless
 * POSTGRES_INTEGRATION_TEST=true.
 */
import { DataSource } from 'typeorm';
import {
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';
import { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_rag_corpus_revision';
const CONCURRENT_CALLERS = 8;

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'RagCorpusRevisionService on PostgreSQL',
  () => {
    let dataSource: DataSource;

    beforeAll(async () => {
      dataSource = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        schema: SCHEMA,
        entities: [RagCorpusState],
        synchronize: false,
        extra: { max: CONCURRENT_CALLERS },
      });
      await dataSource.initialize();
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    beforeEach(async () => {
      await dataSource.getRepository(RagCorpusState).clear();
    });

    it('survives concurrent first calls on an empty table', async () => {
      const callers = Array.from(
        { length: CONCURRENT_CALLERS },
        () =>
          new RagCorpusRevisionService(
            dataSource.getRepository(RagCorpusState),
          ),
      );

      const revisions = await Promise.all(
        callers.map((service) => service.currentRevision()),
      );

      expect(revisions).toEqual(Array(CONCURRENT_CALLERS).fill(1));
      expect(await dataSource.getRepository(RagCorpusState).count()).toBe(1);
    });

    it('bumps from a concurrently created row', async () => {
      const service = new RagCorpusRevisionService(
        dataSource.getRepository(RagCorpusState),
      );

      const [current, bumped] = await Promise.all([
        service.currentRevision(),
        service.bump('test'),
      ]);

      expect(current).toBeGreaterThanOrEqual(1);
      expect(bumped).toBe(2);
      expect(await service.currentRevision()).toBe(2);
    });
  },
);
