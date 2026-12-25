import { Logger } from '@nestjs/common';
import {
  RAG_WORKER_RETRY_DELAY_MS,
  RagBackgroundWorker,
} from './rag-background.worker';
import type { AppConfig } from '../common/config/app-config.service';
import type { RagExperienceCaptureService } from './rag-experience-capture.service';
import type { RagShadowEvaluationService } from './rag-shadow-evaluation.service';
import type { RagExperienceQueryRepository } from './rag-experience.query.repository';
import type { RagWorkerDeferralRepository } from './rag-worker-deferral.repository';
import { RagWorkerStage } from './entities/rag-worker-deferral.entity';

/**
 * In-memory stand-in for the `rag_worker_deferrals` table and the two backlog
 * queries that read it, with a controllable clock. Several worker instances
 * can share one store, which is how a restart is simulated.
 */
class DeferralStore {
  now = 1_000_000;
  readonly retryAt = new Map<string, number>();

  readonly repository = {
    defer: jest.fn(
      async (stage: RagWorkerStage, runId: string, delayMs: number) => {
        this.retryAt.set(`${stage}:${runId}`, this.now + delayMs);
      },
    ),
    park: jest.fn(async (stage: RagWorkerStage, runId: string) => {
      this.retryAt.set(`${stage}:${runId}`, Number.POSITIVE_INFINITY);
    }),
  };

  due(stage: RagWorkerStage, runIds: string[]): string[] {
    return runIds.filter((runId) => {
      const at = this.retryAt.get(`${stage}:${runId}`);
      return at === undefined || at <= this.now;
    });
  }
}

const SAVED = {
  status: 'saved',
  id: 'exp-1',
  created: true,
  canonicalText: 'COMMUNITY_1_1',
};

describe('RagBackgroundWorker', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function config(
    overrides: Partial<{ capture: boolean; shadow: boolean }> = {},
  ): AppConfig {
    return {
      rag: {
        captureEnabled: () => overrides.capture ?? true,
        shadowRetrievalEnabled: () => overrides.shadow ?? true,
        autoResolveEnabled: () => false,
        workerBatchSize: () => 20,
        workerConcurrency: () => 2,
        workerIntervalMs: () => 5_000,
      },
    } as AppConfig;
  }

  function worker(parts: {
    experiences: Partial<Record<keyof RagExperienceQueryRepository, unknown>>;
    deferrals?: Partial<RagWorkerDeferralRepository>;
    save?: jest.Mock;
    evaluateForRun?: jest.Mock;
    appConfig?: AppConfig;
  }): RagBackgroundWorker {
    return new RagBackgroundWorker(
      {
        findCompletedRunIdsWithoutExperience: async () => [],
        findRunIdsNeedingShadowEvaluation: async () => [],
        ...parts.experiences,
      } as unknown as RagExperienceQueryRepository,
      (parts.deferrals ?? {
        defer: jest.fn(async () => undefined),
        park: jest.fn(async () => undefined),
      }) as RagWorkerDeferralRepository,
      {
        saveCandidateFromUnderstandingRun: parts.save ?? jest.fn(),
      } as unknown as RagExperienceCaptureService,
      {
        evaluateForRun: parts.evaluateForRun ?? jest.fn(),
      } as unknown as RagShadowEvaluationService,
      parts.appConfig ?? config(),
    );
  }

  it('defers a failed capture in the store and keeps the batch moving', async () => {
    const store = new DeferralStore();
    const pending = ['run-broken', 'run-ok'];
    const finder = jest.fn(async () =>
      store.due(RagWorkerStage.CAPTURE, pending),
    );
    const save = jest.fn(async (runId: string) => {
      if (runId === 'run-broken') {
        throw new Error('embedding down');
      }
      pending.splice(pending.indexOf(runId), 1);
      return SAVED;
    });
    const subject = worker({
      experiences: { findCompletedRunIdsWithoutExperience: finder },
      deferrals: store.repository,
      save,
    });

    expect(await subject.processPending()).toEqual({
      processed: 1,
      skipped: 1,
    });
    expect(store.repository.defer).toHaveBeenCalledWith(
      RagWorkerStage.CAPTURE,
      'run-broken',
      RAG_WORKER_RETRY_DELAY_MS,
    );
    expect(finder).toHaveBeenLastCalledWith(20);
    // Deferred: the next pass does not pick the failed run up again.
    expect(await subject.processPending()).toEqual({
      processed: 0,
      skipped: 0,
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('parks a capture skipped for a permanent reason and retries a transient one', async () => {
    const store = new DeferralStore();
    const pending = ['run-old-pipeline', 'run-no-embedding'];
    const finder = jest.fn(async () =>
      store.due(RagWorkerStage.CAPTURE, pending),
    );
    const save = jest.fn(async (runId: string) => ({
      status: 'skipped',
      reason:
        runId === 'run-old-pipeline'
          ? 'missing_pipeline_version'
          : 'embedding_unavailable',
    }));
    const subject = worker({
      experiences: { findCompletedRunIdsWithoutExperience: finder },
      deferrals: store.repository,
      save,
    });

    expect(await subject.processPending()).toEqual({
      processed: 0,
      skipped: 2,
    });
    expect(store.repository.park).toHaveBeenCalledWith(
      RagWorkerStage.CAPTURE,
      'run-old-pipeline',
    );
    expect(store.repository.defer).toHaveBeenCalledWith(
      RagWorkerStage.CAPTURE,
      'run-no-embedding',
      RAG_WORKER_RETRY_DELAY_MS,
    );

    // After the retry delay only the transient skip comes back.
    store.now += RAG_WORKER_RETRY_DELAY_MS;
    await subject.processPending();
    store.now += 365 * 24 * 60 * 60 * 1000;
    await subject.processPending();
    const attempts = (run: string) =>
      save.mock.calls.filter(([runId]) => runId === run).length;
    expect(attempts('run-old-pipeline')).toBe(1);
    expect(attempts('run-no-embedding')).toBe(3);
  });

  it('a new worker instance honours deferrals stored before the restart', async () => {
    const store = new DeferralStore();
    const pending = ['run-1'];
    const finder = async () => store.due(RagWorkerStage.CAPTURE, pending);
    const failing = jest.fn().mockRejectedValue(new Error('embedding down'));
    await worker({
      experiences: { findCompletedRunIdsWithoutExperience: finder },
      deferrals: store.repository,
      save: failing,
    }).processPending();

    const save = jest.fn(async () => SAVED);
    const restarted = worker({
      experiences: { findCompletedRunIdsWithoutExperience: finder },
      deferrals: store.repository,
      save,
    });
    expect(await restarted.processPending()).toEqual({
      processed: 0,
      skipped: 0,
    });
    expect(save).not.toHaveBeenCalled();

    store.now += RAG_WORKER_RETRY_DELAY_MS;
    expect(await restarted.processPending()).toEqual({
      processed: 1,
      skipped: 0,
    });
    expect(save).toHaveBeenCalledWith('run-1');
  });

  it('defers a failed shadow evaluation under the shadow stage', async () => {
    const store = new DeferralStore();
    const evaluateForRun = jest.fn().mockRejectedValue(new Error('db down'));
    const subject = worker({
      experiences: {
        findRunIdsNeedingShadowEvaluation: async () =>
          store.due(RagWorkerStage.SHADOW, ['run-1']),
        findByUnderstandingRunId: async () => ({
          id: 'exp-1',
          canonicalText: 'storm cell toward COMMUNITY_1_1',
          contextRepresentation: '',
        }),
      },
      deferrals: store.repository,
      evaluateForRun,
      appConfig: config({ capture: false }),
    });

    expect(await subject.processPending()).toEqual({
      processed: 0,
      skipped: 1,
    });
    expect(store.repository.defer).toHaveBeenCalledWith(
      RagWorkerStage.SHADOW,
      'run-1',
      RAG_WORKER_RETRY_DELAY_MS,
    );
    expect(await subject.processPending()).toEqual({
      processed: 0,
      skipped: 0,
    });
    expect(evaluateForRun).toHaveBeenCalledTimes(1);
  });

  it('a deferral that cannot be stored does not stop the batch', async () => {
    const save = jest
      .fn()
      .mockRejectedValueOnce(new Error('embedding down'))
      .mockResolvedValueOnce(SAVED);
    const subject = worker({
      experiences: {
        findCompletedRunIdsWithoutExperience: async () => ['run-a', 'run-b'],
      },
      deferrals: {
        defer: jest.fn().mockRejectedValue(new Error('connection reset')),
      },
      save,
      appConfig: config({ shadow: false }),
    });

    const warn = jest.spyOn(Logger.prototype, 'warn');
    expect(await subject.processPending()).toEqual({
      processed: 1,
      skipped: 1,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('rag_background_worker_defer_failed'),
    );
  });

  it('does not block bootstrap on the first embedding pass', async () => {
    const subject = worker({
      experiences: {
        findCompletedRunIdsWithoutExperience: async () => {
          throw new Error('should not run during bootstrap');
        },
      },
    });
    await expect(subject.start()).resolves.toBe(true);
    await subject.onModuleDestroy();
  });

  it('waits for the pass in progress on shutdown, before connections close', async () => {
    let release: (ids: string[]) => void = () => undefined;
    const pending = new Promise<string[]>((resolve) => {
      release = resolve;
    });
    const subject = worker({
      experiences: { findCompletedRunIdsWithoutExperience: () => pending },
    });
    await subject.start();
    await new Promise((resolve) => setImmediate(resolve));

    let stopped = false;
    const stopping = subject.onModuleDestroy().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);

    release([]);
    await stopping;
    expect(stopped).toBe(true);
  });

  it('is disabled when neither capture nor shadow retrieval is on', async () => {
    const subject = worker({
      experiences: {},
      appConfig: config({ capture: false, shadow: false }),
    });
    await expect(subject.start()).resolves.toBe(false);
  });

  it('re-runs shadow evaluation after restart when the eval is missing', async () => {
    const evaluateForRun = jest.fn(async () => ({ id: 'eval-1' }));
    const subject = worker({
      experiences: {
        findRunIdsNeedingShadowEvaluation: async () => ['run-1'],
        findByUnderstandingRunId: async () => ({
          id: 'exp-1',
          canonicalText: 'storm cell toward COMMUNITY_1_1',
          contextRepresentation:
            'current COMMUNITY_1_1\nREPLY_1: parent COMMUNITY_1_2',
          contextRepresentationVersion: '1',
        }),
      },
      evaluateForRun,
    });
    await subject.processPending();
    await subject.processPending();
    expect(evaluateForRun).toHaveBeenCalledTimes(2);
    expect(evaluateForRun).toHaveBeenCalledWith(
      expect.objectContaining({
        queryContextRepresentation:
          'current COMMUNITY_1_1\nREPLY_1: parent COMMUNITY_1_2',
        queryContextRepresentationVersion: '1',
      }),
    );
  });
});
