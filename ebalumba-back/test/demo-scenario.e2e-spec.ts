import type { AddressInfo } from 'net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { bagOfWordsEmbeddingProvider } from '../src/ai/testing/bag-of-words-embedding';
import { AppModule } from '../src/app.module';
import {
  applyEnvOverrides,
  e2eDatabaseEnabled,
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../src/common/config/integration-test-env';
import { configureHttpApplication } from '../src/common/http/configure-http-application';
import { describeWhen } from '../src/common/testing/describe-when';
import { EMBEDDING_PROVIDER } from '../src/common/tokens';
import { ConsoleScenarioReporter } from '../src/demo-scenario/console-reporter';
import { HttpScenarioApi } from '../src/demo-scenario/http-scenario-api';
import {
  runDemoScenario,
  type ScenarioSummary,
} from '../src/demo-scenario/scenario-runner';
import { DEMO_SCENARIO_STEPS } from '../src/demo-scenario/scenario-steps';
import type { PipelineInsightDto } from '../src/insights/dto/pipeline-insight.dto';
import { SseRecorder } from '../src/demo-scenario/sse-recorder';
import { RagCorpusRevisionService } from '../src/rag/rag-corpus-revision.service';
import { RagExperienceQueryRepository } from '../src/rag/rag-experience.query.repository';
import {
  createPgIntegrationDatabase,
  dropPgIntegrationDatabase,
} from './pg-integration-schema';

const describeIfDb = describeWhen(
  e2eDatabaseEnabled(),
  SKIP_REASONS.e2eDatabase,
);

/** A fresh database next to the configured one; migrations and seeds build it. */
const DATABASE = 'it_demo_scenario';
const WEBHOOK_SECRET = 'e2e-demo-scenario-secret';

/**
 * The demo scenario end to end: the real application (migrations, seeds,
 * official alert provider, workers) on a fresh database and the shared Redis,
 * the RAG corpus stored by the startup seed step exactly as on a fresh
 * `docker compose up`, then exactly the step definitions
 * `npm run demo:scenario` runs, over HTTP and SSE. AI is off, so every step must resolve by rule,
 * contract or Local RAG; only the LLM step is skipped. The environment
 * overrides take effect because configuration is read when the application
 * is created, not when its modules are imported.
 *
 * One substitution: embeddings are deterministic bag-of-words vectors (for
 * live processing and the startup corpus bootstrap alike). The local model is an ES module loaded
 * with a dynamic import, which Jest's CommonJS runtime cannot execute (its
 * ESM mode in turn cannot load LangChain's dependencies on Node 22). The same
 * steps run with the real model through `npm run demo:scenario`.
 */
describeIfDb('Demo scenario (e2e)', () => {
  let admin: DataSource;
  let app: NestExpressApplication | undefined;
  let restoreEnv: () => void = () => undefined;
  let baseUrl = '';
  const output: string[] = [];

  beforeAll(async () => {
    const connection = postgresIntegrationEnv();
    admin = new DataSource({
      type: 'postgres',
      host: connection.host,
      port: connection.port,
      username: connection.user,
      password: connection.password,
      database: connection.database,
    });
    await admin.initialize();
    await dropPgIntegrationDatabase(admin, DATABASE);
    await createPgIntegrationDatabase(admin, DATABASE);
    restoreEnv = applyEnvOverrides({
      POSTGRES_DB: DATABASE,
      AI_ENABLED: 'false',
      RAG_AUTO_RESOLVE_ENABLED: 'true',
      OFFICIAL_ALERT_PROVIDER: 'demo',
      OFFICIAL_ALERT_WEBHOOK_SECRET: WEBHOOK_SECRET,
      TELEGRAM_ENABLED: 'false',
      LOG_LEVEL: 'warn',
    });
    const appModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EMBEDDING_PROVIDER)
      .useValue(bagOfWordsEmbeddingProvider)
      .compile();
    app = appModule.createNestApplication<NestExpressApplication>({
      rawBody: true,
      logger: ['error', 'warn'],
    });
    configureHttpApplication(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}/api/v1`;
  }, 600_000);

  afterAll(async () => {
    await app?.close();
    restoreEnv();
    if (admin?.isInitialized) {
      await dropPgIntegrationDatabase(admin, DATABASE);
      await admin.destroy();
    }
  });

  it('answers GET /health with 200', async () => {
    const response = await fetch(`${baseUrl}/health`);

    expect(response.status).toBe(200);
  });

  it('stores the labeled corpus at startup, with no manual bootstrap', async () => {
    const started = app as NestExpressApplication;
    await expect(
      started.get(RagExperienceQueryRepository).countVerified(),
    ).resolves.toBeGreaterThan(0);
    await expect(
      started.get(RagCorpusRevisionService).bootstrapInputsHash(),
    ).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it('passes every step with AI off (only the LLM step is skipped) and counts the resolutions', async () => {
    const summary: ScenarioSummary = await runDemoScenario({
      api: new HttpScenarioApi(baseUrl),
      steps: DEMO_SCENARIO_STEPS,
      reporter: new ConsoleScenarioReporter((line) => output.push(line)),
      fast: true,
      webhookSecret: WEBHOOK_SECRET,
      stream: new SseRecorder(`${baseUrl}/stream`),
    });

    const failures = summary.results
      .filter((result) => result.status === 'failed')
      .map((result) => ({
        step: result.step.id,
        error: result.error,
        failedChecks: (result.outcome?.checks ?? [])
          .filter((check) => !check.pass)
          .map((check) => `${check.label} (got ${check.actual ?? '?'})`),
      }));
    expect(failures).toEqual([]);
    expect(
      summary.results
        .filter((result) => result.status === 'skipped')
        .map((result) => result.step.id),
    ).toEqual(['llm-vague-message']);
    expect(summary.passed).toBe(DEMO_SCENARIO_STEPS.length - 1);

    // The pipeline insights count how the scenario messages were resolved.
    const response = await fetch(`${baseUrl}/insights/pipeline?period=day`);
    const insight = (await response.json()) as PipelineInsightDto;

    expect(response.status).toBe(200);
    expect(insight.totals.resolutions).toEqual({
      DETERMINISTIC: 6,
      CONTRACT: 2,
      LOCAL_RAG: 2,
      LLM: 0,
      AGENT: 0,
      UNRESOLVED: 2,
    });
    expect(insight.totals.llm.calls).toBe(0);
    expect(insight.llmCallsPerMessage.at(-1)?.value).toBe(0);
    expect(Object.keys(insight.totals.averageNodeDurationsMs)).toEqual(
      expect.arrayContaining(['normalize', 'linkClaims', 'validate']),
    );
  }, 300_000);
});
