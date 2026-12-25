import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { BackgroundWorker } from '../common/bootstrap/bootstrap-phase';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProcessingStatus } from '../common/enums';
import { serializeError } from '../common/logging/error-serialize';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { FAILED_RETRY_MAX, evaluateFailedRetry } from './retry-policy';
import { ReplyContextLifecycleService } from './reply-context-lifecycle.service';
import { ThreatGraph } from './threat.graph';
import { PeriodicWorker } from '../common/periodic-worker';

export const FAILED_MESSAGE_RETRY_BATCH_SIZE = 100;

@Injectable()
export class FailedMessageRetryService
  implements BackgroundWorker, OnModuleDestroy
{
  private readonly logger = new Logger(FailedMessageRetryService.name);
  private readonly worker = new PeriodicWorker(() => this.retryPass());

  constructor(
    @InjectRepository(RawMessage)
    private readonly rawMessages: Repository<RawMessage>,
    private readonly threatGraph: ThreatGraph,
    private readonly appConfig: AppConfig,
    private readonly replyLifecycle: ReplyContextLifecycleService,
  ) {}

  readonly workerName = 'failed-message-retry';

  /**
   * Starts a first pass over due FAILED messages without waiting for it (a
   * pass retries messages one by one and must not hold back the HTTP
   * listener), then schedules the periodic pass.
   */
  start(): Promise<boolean> {
    void this.worker.run();
    this.worker.schedule(this.appConfig.processing.failedRetryIntervalMs());
    return Promise.resolve(true);
  }

  onModuleDestroy(): void {
    this.worker.stop();
  }

  async reconcileFailedMessages(): Promise<{
    retried: number;
    skipped: number;
  }> {
    const due = await this.findDueFailedMessages();
    const now = Date.now();
    let retried = 0;
    let skipped = 0;
    for (const message of due) {
      if (evaluateFailedRetry(message, { now }) !== 'due') {
        skipped += 1;
        continue;
      }
      this.logger.log(
        JSON.stringify({
          event: 'failed_message_retry',
          rawMessageId: message.id,
          retryCount: message.retryCount,
        }),
      );
      try {
        const outcome = await this.threatGraph.retryFailed(message);
        if (!outcome) {
          skipped += 1;
          continue;
        }
        // Descendants read this message as reply context; only a message
        // understood again can change what they see. A downstream-only retry
        // reuses the stored understanding, so they stay as they are.
        if (outcome.scope === 'full') {
          await this.notifyReplyDescendants(message);
        }
        retried += 1;
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'failed_message_retry_failed',
            rawMessageId: message.id,
            error: serializeError(error),
          }),
        );
      }
    }
    return { retried, skipped };
  }

  /** A failed descendant notification does not undo the retry it follows. */
  private async notifyReplyDescendants(message: RawMessage): Promise<void> {
    try {
      await this.replyLifecycle.reprocessReplyChildren(
        message,
        new Set([message.id]),
      );
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'failed_message_retry_descendant_notify_failed',
          rawMessageId: message.id,
          error: serializeError(error),
        }),
      );
    }
  }

  private async retryPass(): Promise<void> {
    try {
      await this.reconcileFailedMessages();
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'failed_message_retry_pass_failed',
          error: serializeError(error),
        }),
      );
    }
  }

  /** Freshest first: the map should show the current situation. */
  private findDueFailedMessages(): Promise<RawMessage[]> {
    return this.rawMessages
      .createQueryBuilder('message')
      .where('message.processingStatus = :status', {
        status: ProcessingStatus.FAILED,
      })
      .andWhere('message.retryCount < :maxRetries', {
        maxRetries: FAILED_RETRY_MAX,
      })
      .andWhere(
        '(message.nextRetryAt IS NULL OR message.nextRetryAt <= :now)',
        { now: new Date() },
      )
      .orderBy('message.publishedAt', 'DESC', 'NULLS LAST')
      .addOrderBy('message.createdAt', 'DESC')
      .take(FAILED_MESSAGE_RETRY_BATCH_SIZE)
      .getMany();
  }
}
