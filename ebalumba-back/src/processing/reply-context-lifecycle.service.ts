import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThanOrEqual, Repository } from 'typeorm';
import { ProcessingStatus, SignalRetractionReason } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { REPLY_DESCENDANT_BATCH_SIZE } from './reply-context-chain';
import { ThreatGraph } from './threat.graph';
import {
  FIND_REPLY_DESCENDANTS_SQL,
  HAS_REPLY_DESCENDANT_SQL,
} from './reply-context-lifecycle.sql';
import {
  findArrivedMissingAncestor,
  findMissingAncestorChildren,
} from './reply-context-missing-ancestor';
import { loadRawMessagesInOrder } from './raw-messages-in-order';

const SEMANTIC_CHILD_STATUSES = [
  ProcessingStatus.PENDING,
  ProcessingStatus.PROCESSING,
  ProcessingStatus.PROCESSED,
  ProcessingStatus.FAILED,
  ProcessingStatus.MISSING_REPLY_CONTEXT,
];

/**
 * Upper bound on the reply children examined by one startup reconciliation
 * (each pass, oldest first within the processing age window). Anything beyond
 * it is picked up when its parent arrives or on the next start, so a large
 * backlog cannot stall startup.
 */
export const STARTUP_RECONCILE_LIMIT = 200;

export interface ReplyReconcileResult {
  reprocessed: number;
  skipped: number;
}

export interface StartupReplyReconcileSummary {
  pending: ReplyReconcileResult;
  missingAncestor: ReplyReconcileResult;
}

@Injectable()
export class ReplyContextLifecycleService {
  private readonly logger = new Logger(ReplyContextLifecycleService.name);

  constructor(
    @InjectRepository(RawMessage)
    private readonly rawMessages: Repository<RawMessage>,
    private readonly threatGraph: ThreatGraph,
    private readonly appConfig: AppConfig,
  ) {}

  /**
   * Startup pass over replies whose context was incomplete when they were
   * processed: children waiting for a parent that has since arrived, and runs
   * built with a missing ancestor that is now stored. Only replies published
   * within the processing age window (`PROCESSING_MAX_MESSAGE_AGE_MINUTES`)
   * are considered, so replies whose parent never arrives drop out of the
   * window instead of filling it on every start. Bounded by
   * {@link STARTUP_RECONCILE_LIMIT} per pass and logged as one summary line.
   */
  async reconcileOnStartup(
    limit: number = STARTUP_RECONCILE_LIMIT,
  ): Promise<StartupReplyReconcileSummary> {
    const pending = await this.reconcilePendingReplyContexts(limit);
    const missingAncestor =
      await this.reconcileMissingAncestorReplyContexts(limit);
    const summary = { pending, missingAncestor };
    const examined =
      pending.reprocessed +
      pending.skipped +
      missingAncestor.reprocessed +
      missingAncestor.skipped;
    const line = JSON.stringify({
      event: 'reply_context_startup_reconcile',
      limit,
      pending,
      missingAncestor,
    });
    if (examined > 0) {
      this.logger.log(line);
    } else {
      this.logger.debug(line);
    }
    return summary;
  }

  async reprocessReplyChildren(
    parent: RawMessage,
    visited: Set<string> = new Set(),
  ): Promise<void> {
    await this.reprocessChildren(
      parent,
      SEMANTIC_CHILD_STATUSES,
      visited,
      'reply_child_reprocess',
    );
  }

  async hasReplyDescendant(parent: RawMessage): Promise<boolean> {
    if (!parent.sourceId || !parent.externalMessageId || !parent.id) {
      return false;
    }
    const rows = await this.rawMessages.query<Array<{ id?: string }>>(
      HAS_REPLY_DESCENDANT_SQL,
      [
        parent.sourceId,
        parent.externalMessageId,
        parent.id,
        this.appConfig.processing.replyContextMaxDepth(),
      ],
    );
    return rows.length > 0;
  }

  async reconcilePendingReplyContexts(
    limit: number = STARTUP_RECONCILE_LIMIT,
  ): Promise<ReplyReconcileResult> {
    const pending = await this.rawMessages.find({
      where: {
        processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
        publishedAt: MoreThanOrEqual(this.reconcileWindowStart()),
      },
      order: { publishedAt: 'ASC', createdAt: 'ASC', id: 'ASC' },
      take: limit,
    });
    const visited = new Set<string>();
    let reprocessed = 0;
    let skipped = 0;
    for (const child of pending) {
      if (visited.has(child.id)) {
        continue;
      }
      const parentExternalId = child.replyToExternalMessageId;
      if (!parentExternalId) {
        skipped += 1;
        continue;
      }
      const parent = await this.rawMessages.findOne({
        where: {
          sourceId: child.sourceId,
          externalMessageId: parentExternalId,
        },
      });
      if (!parent) {
        skipped += 1;
        continue;
      }
      visited.add(child.id);
      this.logger.debug(
        JSON.stringify({
          event: 'reply_context_reconcile',
          childRawMessageId: child.id,
          parentRawMessageId: parent.id,
        }),
      );
      if (
        await this.reprocessChild(child, parent.id, 'reply_context_reconcile')
      ) {
        reprocessed += 1;
      }
    }
    return { reprocessed, skipped };
  }

  /** Oldest publication time a startup reconciliation considers. */
  private reconcileWindowStart(): Date {
    return new Date(Date.now() - this.appConfig.processing.maxMessageAgeMs());
  }

  async reconcileMissingAncestorReplyContexts(
    limit: number = STARTUP_RECONCILE_LIMIT,
  ): Promise<ReplyReconcileResult> {
    const visited = new Set<string>();
    let reprocessed = 0;
    let skipped = 0;
    const maxDepth = this.appConfig.processing.replyContextMaxDepth();
    const publishedSince = this.reconcileWindowStart();
    while (visited.size < limit) {
      const batchSize = Math.min(
        REPLY_DESCENDANT_BATCH_SIZE,
        limit - visited.size,
      );
      const batch = await findMissingAncestorChildren(
        this.rawMessages,
        visited,
        batchSize,
        publishedSince,
      );
      if (batch.length === 0) {
        return { reprocessed, skipped };
      }
      const seenBefore = visited.size;
      for (const row of batch) {
        if (visited.has(row.child.id)) {
          continue;
        }
        visited.add(row.child.id);
        const ancestor = await findArrivedMissingAncestor(
          this.rawMessages,
          row.child,
          row.replyContextSnapshot,
          maxDepth,
        );
        if (!ancestor) {
          skipped += 1;
          continue;
        }
        this.logger.debug(
          JSON.stringify({
            event: 'reply_missing_ancestor_reconcile',
            childRawMessageId: row.child.id,
            parentRawMessageId: ancestor.id,
          }),
        );
        if (
          await this.reprocessChild(
            row.child,
            ancestor.id,
            'reply_missing_ancestor_reconcile',
          )
        ) {
          reprocessed += 1;
        }
      }
      if (batch.length < batchSize || visited.size === seenBefore) {
        return { reprocessed, skipped };
      }
    }
    return { reprocessed, skipped };
  }

  private async reprocessChildren(
    parent: RawMessage,
    statuses: ProcessingStatus[],
    visited: Set<string>,
    event: string,
  ): Promise<void> {
    visited.add(parent.id);
    while (true) {
      const descendants = await this.findReplyDescendants(
        parent,
        statuses,
        visited,
      );
      if (descendants.length === 0) {
        return;
      }
      let processedInBatch = 0;
      for (const child of descendants) {
        if (visited.has(child.id)) {
          continue;
        }
        if (!statuses.includes(child.processingStatus)) {
          visited.add(child.id);
          continue;
        }
        visited.add(child.id);
        await this.reprocessChild(child, parent.id, event);
        processedInBatch += 1;
      }
      if (
        descendants.length < REPLY_DESCENDANT_BATCH_SIZE ||
        processedInBatch === 0
      ) {
        return;
      }
    }
  }

  private async reprocessChild(
    child: RawMessage,
    parentRawMessageId: string,
    event: string,
  ): Promise<boolean> {
    this.logger.debug(
      JSON.stringify({
        event,
        parentRawMessageId,
        childRawMessageId: child.id,
        childExternalMessageId: child.externalMessageId,
      }),
    );
    try {
      await this.threatGraph.reprocess(
        child,
        SignalRetractionReason.REPROCESSED,
      );
      return true;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: `${event}_failed`,
          parentRawMessageId,
          childRawMessageId: child.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return false;
    }
  }

  private async findReplyDescendants(
    parent: RawMessage,
    statuses: ProcessingStatus[],
    excluded: Set<string>,
  ): Promise<RawMessage[]> {
    const rows = await this.rawMessages.query<Array<{ id: string }>>(
      FIND_REPLY_DESCENDANTS_SQL,
      [
        parent.sourceId,
        parent.externalMessageId,
        statuses,
        parent.id,
        this.appConfig.processing.replyContextMaxDepth(),
        REPLY_DESCENDANT_BATCH_SIZE,
        [...excluded],
      ],
    );
    return loadRawMessagesInOrder(
      this.rawMessages,
      rows.map((row) => row.id),
    );
  }
}
