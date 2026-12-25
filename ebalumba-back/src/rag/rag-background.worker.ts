import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { BackgroundWorker } from '../common/bootstrap/bootstrap-phase';
import { AppConfig } from '../common/config/app-config.service';
import { serializeError } from '../common/logging/error-serialize';
import {
  PERMANENT_CAPTURE_SKIP_REASONS,
  RagExperienceCaptureService,
} from './rag-experience-capture.service';
import { RagShadowEvaluationService } from './rag-shadow-evaluation.service';
import { RagExperienceQueryRepository } from './rag-experience.query.repository';
import { RagWorkerDeferralRepository } from './rag-worker-deferral.repository';
import { RagWorkerStage } from './entities/rag-worker-deferral.entity';

/**
 * A run whose capture or shadow attempt failed is retried after this delay,
 * so that one failing run cannot hold the head of a limited batch. The retry
 * time is stored (`rag_worker_deferrals`), so it holds across restarts. A
 * capture skipped for a permanent reason (`PERMANENT_CAPTURE_SKIP_REASONS`)
 * is parked instead and never retried.
 */
export const RAG_WORKER_RETRY_DELAY_MS = 10 * 60 * 1000;

@Injectable()
export class RagBackgroundWorker implements BackgroundWorker, OnModuleDestroy {
  private readonly logger = new Logger(RagBackgroundWorker.name);
  private timer: NodeJS.Timeout | null = null;
  /** The pass in progress; shutdown waits for it before connections close. */
  private inFlight: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly experiences: RagExperienceQueryRepository,
    private readonly deferrals: RagWorkerDeferralRepository,
    private readonly capture: RagExperienceCaptureService,
    private readonly shadow: RagShadowEvaluationService,
    private readonly appConfig: AppConfig,
  ) {}

  readonly workerName = 'rag-capture-shadow';

  /**
   * Disabled when neither capture nor shadow retrieval is on. The first pass
   * runs on the next tick so a capture backlog does not hold up startup.
   */
  start(): Promise<boolean> {
    if (
      !this.appConfig.rag.captureEnabled() &&
      !this.appConfig.rag.shadowRetrievalEnabled()
    ) {
      return Promise.resolve(false);
    }
    this.startTimer();
    setImmediate(() => {
      void this.runPass();
    });
    return Promise.resolve(true);
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.inFlight;
  }

  async processPending(): Promise<{ processed: number; skipped: number }> {
    let processed = 0;
    let skipped = 0;
    if (this.appConfig.rag.captureEnabled()) {
      const runIds =
        await this.experiences.findCompletedRunIdsWithoutExperience(
          this.appConfig.rag.workerBatchSize(),
        );
      await mapPool(
        runIds,
        this.appConfig.rag.workerConcurrency(),
        async (runId) => {
          const outcome = await this.processCapture(runId);
          if (outcome === 'processed') {
            processed += 1;
            return;
          }
          skipped += 1;
          await this.defer(RagWorkerStage.CAPTURE, runId, outcome);
        },
      );
    }
    if (this.appConfig.rag.shadowRetrievalEnabled()) {
      const shadowIds =
        await this.experiences.findRunIdsNeedingShadowEvaluation(
          this.appConfig.rag.workerBatchSize(),
        );
      await mapPool(
        shadowIds,
        this.appConfig.rag.workerConcurrency(),
        async (runId) => {
          const outcome = await this.processShadow(runId);
          if (outcome === 'processed') {
            processed += 1;
          } else {
            skipped += 1;
            await this.defer(RagWorkerStage.SHADOW, runId, 'retry');
          }
        },
      );
    }
    return { processed, skipped };
  }

  /** `retry` for a transient failure, `permanent` for a skip a retry cannot change. */
  private async processCapture(
    runId: string,
  ): Promise<'processed' | 'retry' | 'permanent'> {
    try {
      const captured =
        await this.capture.saveCandidateFromUnderstandingRun(runId);
      if (captured.status === 'saved') {
        return 'processed';
      }
      return PERMANENT_CAPTURE_SKIP_REASONS.has(captured.reason)
        ? 'permanent'
        : 'retry';
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'rag_background_worker_run_failed',
          understandingRunId: runId,
          error: serializeError(error),
        }),
      );
      return 'retry';
    }
  }

  private async processShadow(runId: string): Promise<'processed' | 'skipped'> {
    try {
      const experience = await this.experiences.findByUnderstandingRunId(runId);
      if (!experience) {
        return 'skipped';
      }
      await this.shadow.evaluateForRun({
        understandingRunId: runId,
        experienceId: experience.id,
        canonicalText: experience.canonicalText,
        queryContextRepresentation:
          experience.contextRepresentation || experience.canonicalText,
        queryContextRepresentationVersion:
          experience.contextRepresentationVersion ?? null,
      });
      return 'processed';
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'rag_background_worker_shadow_failed',
          understandingRunId: runId,
          error: serializeError(error),
        }),
      );
      return 'skipped';
    }
  }

  /**
   * Retries the run after `RAG_WORKER_RETRY_DELAY_MS`, or parks it for good.
   * A deferral that cannot be stored only means the run comes back in the
   * next pass; it must not stop the rest of the batch.
   */
  private async defer(
    stage: RagWorkerStage,
    runId: string,
    kind: 'retry' | 'permanent',
  ): Promise<void> {
    try {
      if (kind === 'permanent') {
        await this.deferrals.park(stage, runId);
      } else {
        await this.deferrals.defer(stage, runId, RAG_WORKER_RETRY_DELAY_MS);
      }
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'rag_background_worker_defer_failed',
          stage,
          understandingRunId: runId,
          error: serializeError(error),
        }),
      );
    }
  }

  private async runPass(): Promise<void> {
    if (this.inFlight || this.stopped) {
      return;
    }
    this.inFlight = this.processPending()
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          JSON.stringify({
            event: 'rag_background_worker_pass_failed',
            error: serializeError(error),
          }),
        );
      })
      .finally(() => {
        this.inFlight = null;
      });
    await this.inFlight;
  }

  private startTimer(): void {
    if (this.timer || this.stopped) {
      return;
    }
    this.timer = setInterval(() => {
      void this.runPass();
    }, this.appConfig.rag.workerIntervalMs());
    this.timer.unref?.();
  }
}

async function mapPool<T>(
  items: T[],
  concurrency: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(
    Array.from({ length: Math.min(workerCount, queue.length) }, async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (item !== undefined) {
          await work(item);
        }
      }
    }),
  );
}
