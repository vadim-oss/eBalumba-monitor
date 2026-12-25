import { Inject, Injectable } from '@nestjs/common';
import { ReplyContextLifecycleService } from '../../../processing/reply-context-lifecycle.service';
import {
  BACKGROUND_WORKERS,
  BackgroundWorker,
  BootstrapPhase,
} from '../bootstrap-phase';

/**
 * Last phase: reconciles replies whose context arrived while the process was
 * down (bounded, see `STARTUP_RECONCILE_LIMIT`), then starts every background
 * worker in declaration order and reports which ones configuration disabled.
 */
@Injectable()
export class WorkersPhase implements BootstrapPhase {
  readonly name = 'workers';

  constructor(
    private readonly replyContexts: ReplyContextLifecycleService,
    @Inject(BACKGROUND_WORKERS)
    private readonly workers: readonly BackgroundWorker[],
  ) {}

  async run(): Promise<string> {
    await this.replyContexts.reconcileOnStartup();
    const started: string[] = [];
    const disabled: string[] = [];
    for (const worker of this.workers) {
      ((await worker.start()) ? started : disabled).push(worker.workerName);
    }
    return formatWorkersSummary(started, disabled);
  }
}

export function formatWorkersSummary(
  started: readonly string[],
  disabled: readonly string[],
): string {
  const head = `Background workers started: ${started.length > 0 ? started.join(', ') : 'none'}`;
  return disabled.length > 0
    ? `${head} (disabled: ${disabled.join(', ')})`
    : head;
}
