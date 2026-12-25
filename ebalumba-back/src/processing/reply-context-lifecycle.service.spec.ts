import { Logger } from '@nestjs/common';
import {
  MessageOrigin,
  ProcessingStatus,
  SignalRetractionReason,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { ReplyContextLifecycleService } from './reply-context-lifecycle.service';
import {
  FIND_REPLY_DESCENDANTS_SQL,
  HAS_REPLY_DESCENDANT_SQL,
} from './reply-context-lifecycle.sql';
import { ThreatGraph } from './threat.graph';

function isProcessingStatus(value: unknown): value is ProcessingStatus {
  return Object.values(ProcessingStatus).some((status) => status === value);
}

function whereStatuses(value: unknown): ProcessingStatus[] | null {
  if (value == null) {
    return null;
  }
  if (isProcessingStatus(value)) {
    return [value];
  }
  if (typeof value === 'object' && value !== null && 'value' in value) {
    const inner = value.value;
    if (Array.isArray(inner)) {
      return inner.filter(isProcessingStatus);
    }
  }
  return null;
}

function whereIds(value: unknown): string[] | null {
  if (typeof value === 'object' && value !== null && 'value' in value) {
    const inner = value.value;
    if (Array.isArray(inner)) {
      return inner.map((id) => String(id));
    }
  }
  return null;
}

function raw(overrides: Partial<RawMessage>): RawMessage {
  return {
    id: overrides.id ?? 'raw',
    sourceId: 'source-1',
    externalMessageId: 'ctx-001',
    replyToExternalMessageId: null,
    text: 'Tornado heading to Port Aldin',
    publishedAt: new Date('2026-09-15T10:00:00.000Z'),
    createdAt: new Date('2026-09-15T10:00:00.000Z'),
    processingStatus: ProcessingStatus.PROCESSED,
    ...overrides,
  } as RawMessage;
}

/** A processing age window that covers every fixture message. */
const AGE_WINDOW_MS = 100 * 365 * 24 * 60 * 60_000;

function telegramConfig(): AppConfig {
  return {
    processing: {
      replyContextMaxDepth: () => 12,
      maxMessageAgeMs: () => AGE_WINDOW_MS,
      replyContextMaxChars: () => 12_000,
    },
  } as unknown as AppConfig;
}

function collectDescendants(
  rows: RawMessage[],
  params: unknown[],
): RawMessage[] {
  const sourceId = String(params[0]);
  const parentExternalId = String(params[1]);
  const statuses = params[2] as ProcessingStatus[];
  const parentId = String(params[3]);
  const maxDepth = Number(params[4]);
  const batch = Number(params[5]);
  const excluded = new Set(
    Array.isArray(params[6]) ? params[6].map((value) => String(value)) : [],
  );
  const collected: RawMessage[] = [];
  const queue: Array<{
    node: RawMessage;
    depth: number;
    visited: Set<string>;
  }> = [];
  for (const row of rows) {
    if (
      row.sourceId === sourceId &&
      row.replyToExternalMessageId === parentExternalId
    ) {
      queue.push({
        node: row,
        depth: 1,
        visited: new Set([parentId, row.id]),
      });
    }
  }
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      break;
    }
    if (statuses.includes(current.node.processingStatus)) {
      collected.push(current.node);
    }
    if (current.depth >= maxDepth) {
      continue;
    }
    for (const row of rows) {
      if (row.sourceId !== sourceId) {
        continue;
      }
      if (row.replyToExternalMessageId !== current.node.externalMessageId) {
        continue;
      }
      if (current.visited.has(row.id)) {
        continue;
      }
      const visited = new Set(current.visited);
      visited.add(row.id);
      queue.push({ node: row, depth: current.depth + 1, visited });
    }
  }
  return collected
    .sort((left, right) => {
      const byTime =
        (left.publishedAt?.getTime() ?? 0) -
        (right.publishedAt?.getTime() ?? 0);
      if (byTime !== 0) {
        return byTime;
      }
      return left.id.localeCompare(right.id);
    })
    .filter((row) => !excluded.has(row.id))
    .slice(0, batch);
}

/** Applies a `MoreThanOrEqual(date)` publication filter of a `find` call. */
function withinWindow(row: RawMessage, filter: unknown): boolean {
  if (
    typeof filter !== 'object' ||
    filter === null ||
    !('value' in filter) ||
    !(filter.value instanceof Date)
  ) {
    return true;
  }
  return row.publishedAt.getTime() >= filter.value.getTime();
}

function createRepo(rows: RawMessage[], runs: MissingAncestorRun[] = []) {
  return {
    find: jest.fn(
      async (opts: { where?: Record<string, unknown>; take?: number } = {}) => {
        const where = opts.where ?? {};
        const matched = rows.filter((row) => {
          const ids = whereIds(where.id);
          if (ids && !ids.includes(row.id)) {
            return false;
          }
          if (
            typeof where.sourceId === 'string' &&
            row.sourceId !== where.sourceId
          ) {
            return false;
          }
          if (
            typeof where.externalMessageId === 'string' &&
            row.externalMessageId !== where.externalMessageId
          ) {
            return false;
          }
          if (
            typeof where.replyToExternalMessageId === 'string' &&
            row.replyToExternalMessageId !== where.replyToExternalMessageId
          ) {
            return false;
          }
          if (!withinWindow(row, where.publishedAt)) {
            return false;
          }
          const statuses = whereStatuses(where.processingStatus);
          if (statuses) {
            return statuses.includes(row.processingStatus);
          }
          if (where.processingStatus != null) {
            return false;
          }
          return true;
        });
        return opts.take == null ? matched : matched.slice(0, opts.take);
      },
    ),
    findOne: jest.fn(async (opts: { where?: Record<string, unknown> }) => {
      const where = opts.where ?? {};
      return (
        rows.find((row) => {
          if (typeof where.id === 'string' && row.id !== where.id) {
            return false;
          }
          if (
            typeof where.sourceId === 'string' &&
            row.sourceId !== where.sourceId
          ) {
            return false;
          }
          if (
            typeof where.externalMessageId === 'string' &&
            row.externalMessageId !== where.externalMessageId
          ) {
            return false;
          }
          return true;
        }) ?? null
      );
    }),
    create: jest.fn((value: Partial<RawMessage>) => value as RawMessage),
    query: jest.fn(async (sql: string, params: unknown[]) => {
      if (sql.includes('message_understanding_runs')) {
        return collectMissingAncestorRuns(rows, runs, params);
      }
      if (sql === HAS_REPLY_DESCENDANT_SQL) {
        const found = collectDescendants(rows, [
          params[0],
          params[1],
          Object.values(ProcessingStatus),
          params[2],
          params[3],
          1,
          [],
        ]);
        return found.slice(0, 1).map((row) => ({ id: row.id }));
      }
      return collectDescendants(rows, params).map((row) => ({ id: row.id }));
    }),
  };
}

type MissingAncestorRun = {
  rawMessageId: string;
  supersededAt?: Date | null;
  snapshot: {
    missingAncestor: boolean;
    items?: Array<{
      rawMessageId: string;
      externalMessageId: string;
      depth: number;
    }>;
  };
};

function collectMissingAncestorRuns(
  rows: RawMessage[],
  runs: MissingAncestorRun[],
  params: unknown[],
): Array<{ id: string; replyContextSnapshot: MissingAncestorRun['snapshot'] }> {
  const excluded = new Set(
    Array.isArray(params[0]) ? params[0].map((value) => String(value)) : [],
  );
  const batch = Number(params[1]);
  const since = params[2] instanceof Date ? params[2].getTime() : -Infinity;
  return rows
    .filter((row) => {
      if (excluded.has(row.id) || row.publishedAt.getTime() < since) {
        return false;
      }
      return runs.some(
        (run) =>
          run.rawMessageId === row.id &&
          run.supersededAt == null &&
          run.snapshot.missingAncestor === true,
      );
    })
    .sort((left, right) => {
      const byTime =
        (left.publishedAt?.getTime() ?? 0) -
        (right.publishedAt?.getTime() ?? 0);
      if (byTime !== 0) {
        return byTime;
      }
      return left.id.localeCompare(right.id);
    })
    .slice(0, batch)
    .map((row) => {
      const run = runs.find((item) => item.rawMessageId === row.id);
      return {
        id: row.id,
        replyContextSnapshot: run?.snapshot ?? { missingAncestor: true },
      };
    });
}

describe('ReplyContextLifecycleService', () => {
  it('retracts and reruns dependent descendants of a semantic parent edit', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      text: 'Changed course to Bayside',
      publishedAt: new Date('2026-09-15T10:01:00.000Z'),
    });
    const grandchild = raw({
      id: 'grandchild',
      externalMessageId: 'ctx-003',
      replyToExternalMessageId: 'ctx-002',
      text: 'Now heading to Sandmere',
      publishedAt: new Date('2026-09-15T10:02:00.000Z'),
    });
    const reprocess = jest
      .fn<Promise<void>, [RawMessage]>()
      .mockResolvedValue(undefined);
    const graph = { reprocess };
    const service = new ReplyContextLifecycleService(
      createRepo([parent, child, grandchild]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(parent, new Set([parent.id]));

    expect(reprocess).toHaveBeenCalledTimes(2);
    expect(reprocess).toHaveBeenNthCalledWith(
      1,
      child,
      SignalRetractionReason.REPROCESSED,
    );
    expect(reprocess).toHaveBeenNthCalledWith(
      2,
      grandchild,
      SignalRetractionReason.REPROCESSED,
    );
  });

  it('reprocesses the stored child entity with its retry bookkeeping, origin and payload', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      publishedAt: new Date('2026-09-15T10:01:00.000Z'),
      retryCount: 2,
      ingestOrigin: MessageOrigin.BULK,
      nextRetryAt: new Date('2026-09-15T11:00:00.000Z'),
      rawPayload: { message: { id: 2 } },
    });
    const runs: MissingAncestorRun[] = [
      { rawMessageId: child.id, snapshot: { missingAncestor: true } },
    ];
    const reprocess = jest
      .fn<Promise<void>, [RawMessage]>()
      .mockResolvedValue(undefined);
    const repo = createRepo([parent, child], runs);
    const service = new ReplyContextLifecycleService(
      repo as never,
      { reprocess } as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(parent);
    await service.reconcileMissingAncestorReplyContexts();

    expect(reprocess).toHaveBeenCalledTimes(2);
    for (const [message] of reprocess.mock.calls) {
      expect(message).toBe(child);
      expect(message).toMatchObject({
        retryCount: 2,
        ingestOrigin: MessageOrigin.BULK,
        rawPayload: { message: { id: 2 } },
      });
    }
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('detects a reply descendant in the same source without filtering status', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const skipped = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.SKIPPED,
    });
    const otherSource = raw({
      id: 'foreign',
      sourceId: 'source-b',
      externalMessageId: 'ctx-009',
      replyToExternalMessageId: 'ctx-001',
    });
    const service = new ReplyContextLifecycleService(
      createRepo([parent, skipped, otherSource]) as never,
      { reprocess: jest.fn() } as unknown as ThreatGraph,
      telegramConfig(),
    );

    await expect(service.hasReplyDescendant(parent)).resolves.toBe(true);
    await expect(
      service.hasReplyDescendant(
        raw({
          id: 'lonely',
          sourceId: 'source-1',
          externalMessageId: 'ctx-lonely',
        }),
      ),
    ).resolves.toBe(false);
  });

  it('does not treat a reply from another source as a descendant', async () => {
    const parent = raw({
      id: 'parent',
      sourceId: 'source-a',
      externalMessageId: 'ctx-001',
    });
    const foreign = raw({
      id: 'foreign',
      sourceId: 'source-b',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
    });
    const service = new ReplyContextLifecycleService(
      createRepo([parent, foreign]) as never,
      { reprocess: jest.fn() } as unknown as ThreatGraph,
      telegramConfig(),
    );

    await expect(service.hasReplyDescendant(parent)).resolves.toBe(false);
  });

  it('does not process the same child twice and never links another source', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
    });
    const otherSourceChild = raw({
      id: 'other-child',
      sourceId: 'source-b',
      externalMessageId: 'ctx-009',
      replyToExternalMessageId: 'ctx-001',
    });
    const repo = createRepo([parent, child, child, otherSourceChild]);
    const graph = {
      reprocess: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ReplyContextLifecycleService(
      repo as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(parent, new Set([parent.id]));

    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).toHaveBeenCalledWith(
      child,
      SignalRetractionReason.REPROCESSED,
    );
    expect(repo.query).toHaveBeenCalledWith(
      FIND_REPLY_DESCENDANTS_SQL,
      expect.arrayContaining(['source-1', 'ctx-001']),
    );
  });

  it('reprocesses a child-before-parent after the parent appears', async () => {
    const parent = raw({
      id: 'parent',
      externalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
      text: 'Changed course to Bayside',
    });
    const graph = {
      reprocess: jest.fn(async (message: RawMessage) => {
        message.processingStatus = ProcessingStatus.PROCESSED;
      }),
    };
    const service = new ReplyContextLifecycleService(
      createRepo([parent, child]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    const first = await service.reconcilePendingReplyContexts();
    expect(first).toEqual({ reprocessed: 1, skipped: 0 });
    expect(graph.reprocess).toHaveBeenCalledWith(
      child,
      SignalRetractionReason.REPROCESSED,
    );

    const second = await service.reconcilePendingReplyContexts();
    expect(second).toEqual({ reprocessed: 0, skipped: 0 });
    expect(graph.reprocess).toHaveBeenCalledTimes(1);
  });

  it('leaves still-missing parents pending after restart reconciliation', async () => {
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
    });
    const graph = {
      reprocess: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ReplyContextLifecycleService(
      createRepo([child]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );
    await expect(service.reconcilePendingReplyContexts()).resolves.toEqual({
      reprocessed: 0,
      skipped: 1,
    });
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(child.processingStatus).toBe(ProcessingStatus.MISSING_REPLY_CONTEXT);
  });

  it('reprocesses PROCESSED children on a semantic parent edit', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const complete = raw({
      id: 'complete',
      externalMessageId: 'ctx-003',
      replyToExternalMessageId: 'ctx-001',
      text: 'Tornado heading to Port Aldin',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const graph = {
      reprocess: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ReplyContextLifecycleService(
      createRepo([parent, complete]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(parent, new Set([parent.id]));

    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).toHaveBeenCalledWith(
      complete,
      SignalRetractionReason.REPROCESSED,
    );
  });

  it('leaves a retryable FAILED status when child reprocessing throws', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      text: 'Another one, same place',
      processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
    });
    const graph = {
      reprocess: jest.fn(async (message: RawMessage) => {
        message.processingStatus = ProcessingStatus.FAILED;
        throw new Error('reprocess boom');
      }),
    };
    const service = new ReplyContextLifecycleService(
      createRepo([parent, child]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(parent, new Set([parent.id]));

    expect(child.processingStatus).toBe(ProcessingStatus.FAILED);
  });

  it('pages 205 descendants in three batches without dropping the remainder', async () => {
    const parent = raw({ id: 'parent', externalMessageId: 'ctx-001' });
    const children = Array.from({ length: 205 }, (_, index) =>
      raw({
        id: `child-${String(index).padStart(3, '0')}`,
        externalMessageId: `child-ext-${String(index).padStart(3, '0')}`,
        replyToExternalMessageId: 'ctx-001',
        publishedAt: new Date(Date.UTC(2026, 8, 15, 10, 0, index)),
      }),
    );
    const reprocess = jest
      .fn<Promise<void>, [RawMessage]>()
      .mockResolvedValue(undefined);
    const repo = createRepo([parent, ...children]);
    const service = new ReplyContextLifecycleService(
      repo as never,
      { reprocess } as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(parent, new Set([parent.id]));

    expect(repo.query).toHaveBeenCalledTimes(3);
    expect(reprocess).toHaveBeenCalledTimes(205);
    expect(reprocess).toHaveBeenNthCalledWith(
      1,
      children[0],
      SignalRetractionReason.REPROCESSED,
    );
    expect(reprocess).toHaveBeenNthCalledWith(
      101,
      children[100],
      SignalRetractionReason.REPROCESSED,
    );
    expect(reprocess).toHaveBeenNthCalledWith(
      205,
      children[204],
      SignalRetractionReason.REPROCESSED,
    );
    const firstExcluded = repo.query.mock.calls[0]?.[1]?.[6] as string[];
    const secondExcluded = repo.query.mock.calls[1]?.[1]?.[6] as string[];
    expect(firstExcluded).toEqual(expect.arrayContaining([parent.id]));
    expect(secondExcluded.length).toBeGreaterThan(firstExcluded.length);
    expect(repo.query).toHaveBeenNthCalledWith(
      1,
      FIND_REPLY_DESCENDANTS_SQL,
      expect.arrayContaining(['source-1', 'ctx-001', 100]),
    );
    expect(repo.query).toHaveBeenNthCalledWith(
      2,
      FIND_REPLY_DESCENDANTS_SQL,
      expect.arrayContaining(['source-1', 'ctx-001', 100]),
    );
    expect(repo.query).toHaveBeenNthCalledWith(
      3,
      FIND_REPLY_DESCENDANTS_SQL,
      expect.arrayContaining(['source-1', 'ctx-001', 100]),
    );
  });

  it('reprocesses PROCESSED descendants when a late ancestor arrives', async () => {
    const ancestorA = raw({
      id: 'raw-a',
      externalMessageId: 'ctx-a',
      text: 'Tornado heading to Port Aldin',
    });
    const childB = raw({
      id: 'raw-b',
      externalMessageId: 'ctx-b',
      replyToExternalMessageId: 'ctx-a',
      text: 'Changed course to Bayside',
      publishedAt: new Date('2026-09-15T10:01:00.000Z'),
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const grandchildC = raw({
      id: 'raw-c',
      externalMessageId: 'ctx-c',
      replyToExternalMessageId: 'ctx-b',
      text: 'Now heading to Sandmere',
      publishedAt: new Date('2026-09-15T10:02:00.000Z'),
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const reprocess = jest
      .fn<Promise<void>, [RawMessage]>()
      .mockResolvedValue(undefined);
    const service = new ReplyContextLifecycleService(
      createRepo([ancestorA, childB, grandchildC]) as never,
      { reprocess } as unknown as ThreatGraph,
      telegramConfig(),
    );

    await service.reprocessReplyChildren(ancestorA, new Set([ancestorA.id]));

    expect(reprocess).toHaveBeenCalledTimes(2);
    expect(reprocess).toHaveBeenNthCalledWith(
      1,
      childB,
      SignalRetractionReason.REPROCESSED,
    );
    expect(reprocess).toHaveBeenNthCalledWith(
      2,
      grandchildC,
      SignalRetractionReason.REPROCESSED,
    );
  });

  it('reprocesses a PROCESSED child whose snapshot still has missingAncestor after the ancestor arrives', async () => {
    const ancestorA = raw({
      id: 'raw-a',
      externalMessageId: 'ctx-a',
      text: 'Tornado heading to Port Aldin',
    });
    const childB = raw({
      id: 'raw-b',
      externalMessageId: 'ctx-b',
      replyToExternalMessageId: 'ctx-a',
      text: 'Changed course to Bayside',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const grandchildC = raw({
      id: 'raw-c',
      externalMessageId: 'ctx-c',
      replyToExternalMessageId: 'ctx-b',
      text: 'Now heading to Sandmere',
      publishedAt: new Date('2026-09-15T10:02:00.000Z'),
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const runs: MissingAncestorRun[] = [
      {
        rawMessageId: grandchildC.id,
        snapshot: {
          missingAncestor: true,
          items: [
            {
              rawMessageId: childB.id,
              externalMessageId: childB.externalMessageId,
              depth: 1,
            },
          ],
        },
      },
    ];
    const reprocess = jest.fn(async () => {
      runs[0].snapshot.missingAncestor = false;
    });
    const service = new ReplyContextLifecycleService(
      createRepo([ancestorA, childB, grandchildC], runs) as never,
      { reprocess } as unknown as ThreatGraph,
      telegramConfig(),
    );

    const first = await service.reconcileMissingAncestorReplyContexts();
    expect(first).toEqual({ reprocessed: 1, skipped: 0 });
    expect(reprocess).toHaveBeenCalledTimes(1);
    expect(reprocess).toHaveBeenCalledWith(
      expect.objectContaining({ id: grandchildC.id }),
      SignalRetractionReason.REPROCESSED,
    );

    const second = await service.reconcileMissingAncestorReplyContexts();
    expect(second).toEqual({ reprocessed: 0, skipped: 0 });
    expect(reprocess).toHaveBeenCalledTimes(1);
  });

  it('does not link a missing ancestor from another sourceId', async () => {
    const foreignParent = raw({
      id: 'raw-a-other',
      sourceId: 'source-b',
      externalMessageId: 'ctx-a',
      text: 'Tornado heading to Port Aldin',
    });
    const childB = raw({
      id: 'raw-b',
      externalMessageId: 'ctx-b',
      replyToExternalMessageId: 'ctx-a',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const grandchildC = raw({
      id: 'raw-c',
      externalMessageId: 'ctx-c',
      replyToExternalMessageId: 'ctx-b',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const reprocess = jest.fn().mockResolvedValue(undefined);
    const service = new ReplyContextLifecycleService(
      createRepo(
        [foreignParent, childB, grandchildC],
        [
          {
            rawMessageId: grandchildC.id,
            snapshot: {
              missingAncestor: true,
              items: [
                {
                  rawMessageId: childB.id,
                  externalMessageId: childB.externalMessageId,
                  depth: 1,
                },
              ],
            },
          },
        ],
      ) as never,
      { reprocess } as unknown as ThreatGraph,
      telegramConfig(),
    );

    await expect(
      service.reconcileMissingAncestorReplyContexts(),
    ).resolves.toEqual({ reprocessed: 0, skipped: 1 });
    expect(reprocess).not.toHaveBeenCalled();
  });
  describe('startup reconciliation', () => {
    function waitingChildren(count: number): RawMessage[] {
      const parent = raw({
        id: 'parent',
        externalMessageId: 'wire-001',
        processingStatus: ProcessingStatus.PROCESSED,
      });
      const children = Array.from({ length: count }, (_, index) =>
        raw({
          id: `child-${index}`,
          externalMessageId: `wire-1${index}`,
          replyToExternalMessageId: 'wire-001',
          processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
          publishedAt: new Date(Date.UTC(2026, 9, 6, 10, index)),
        }),
      );
      return [parent, ...children];
    }

    function orphanRuns(count: number): {
      rows: RawMessage[];
      runs: MissingAncestorRun[];
    } {
      const rows = Array.from({ length: count }, (_, index) =>
        raw({
          id: `orphan-${index}`,
          externalMessageId: `wire-2${index}`,
          replyToExternalMessageId: 'wire-200',
          processingStatus: ProcessingStatus.PROCESSED,
          publishedAt: new Date(Date.UTC(2026, 9, 6, 11, index)),
        }),
      );
      const runs: MissingAncestorRun[] = rows.map((row) => ({
        rawMessageId: row.id,
        snapshot: { missingAncestor: true },
      }));
      return { rows, runs };
    }

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('examines at most the limit of waiting children, oldest first', async () => {
      const repo = createRepo(waitingChildren(3));
      const reprocess = jest
        .fn<Promise<void>, [RawMessage]>()
        .mockResolvedValue(undefined);
      const service = new ReplyContextLifecycleService(
        repo as never,
        { reprocess } as unknown as ThreatGraph,
        telegramConfig(),
      );

      await expect(service.reconcilePendingReplyContexts(2)).resolves.toEqual({
        reprocessed: 2,
        skipped: 0,
      });
      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { publishedAt: 'ASC', createdAt: 'ASC', id: 'ASC' },
          take: 2,
        }),
      );
      expect(reprocess.mock.calls.map(([message]) => message.id)).toEqual([
        'child-0',
        'child-1',
      ]);
    });

    it('considers only replies inside the processing age window', async () => {
      const now = Date.now();
      const recentPending = raw({
        id: 'recent-pending',
        externalMessageId: 'r-1',
        replyToExternalMessageId: 'gone-1',
        processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
        publishedAt: new Date(now - 5 * 60_000),
      });
      const oldPending = raw({
        id: 'old-pending',
        externalMessageId: 'r-2',
        replyToExternalMessageId: 'gone-2',
        processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
        publishedAt: new Date(now - 60 * 60_000),
      });
      const recentOrphan = raw({
        id: 'recent-orphan',
        externalMessageId: 'r-3',
        replyToExternalMessageId: 'gone-3',
        publishedAt: new Date(now - 5 * 60_000),
      });
      const oldOrphan = raw({
        id: 'old-orphan',
        externalMessageId: 'r-4',
        replyToExternalMessageId: 'gone-4',
        publishedAt: new Date(now - 60 * 60_000),
      });
      const repo = createRepo(
        [recentPending, oldPending, recentOrphan, oldOrphan],
        [recentOrphan, oldOrphan].map((row) => ({
          rawMessageId: row.id,
          snapshot: { missingAncestor: true },
        })),
      );
      const service = new ReplyContextLifecycleService(
        repo as never,
        { reprocess: jest.fn() } as unknown as ThreatGraph,
        {
          processing: {
            replyContextMaxDepth: () => 12,
            maxMessageAgeMs: () => 30 * 60_000,
          },
        } as unknown as AppConfig,
      );

      await expect(service.reconcileOnStartup()).resolves.toEqual({
        pending: { reprocessed: 0, skipped: 1 },
        missingAncestor: { reprocessed: 0, skipped: 1 },
      });
    });

    it('stops the missing-ancestor pass at the limit', async () => {
      const { rows, runs } = orphanRuns(3);
      const repo = createRepo(rows, runs);
      const service = new ReplyContextLifecycleService(
        repo as never,
        { reprocess: jest.fn() } as unknown as ThreatGraph,
        telegramConfig(),
      );

      await expect(
        service.reconcileMissingAncestorReplyContexts(2),
      ).resolves.toEqual({ reprocessed: 0, skipped: 2 });
      const runQueries = repo.query.mock.calls.filter(([sql]) =>
        String(sql).includes('message_understanding_runs'),
      );
      expect(runQueries.every(([, params]) => Number(params[1]) <= 2)).toBe(
        true,
      );
    });

    it('logs one summary line when it found work and stays quiet otherwise', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const debugSpy = jest
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation();
      const busy = new ReplyContextLifecycleService(
        createRepo(waitingChildren(2)) as never,
        { reprocess: jest.fn() } as unknown as ThreatGraph,
        telegramConfig(),
      );
      await expect(busy.reconcileOnStartup()).resolves.toEqual({
        pending: { reprocessed: 2, skipped: 0 },
        missingAncestor: { reprocessed: 0, skipped: 0 },
      });
      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"reply_context_startup_reconcile"'),
      );

      logSpy.mockClear();
      const idle = new ReplyContextLifecycleService(
        createRepo([]) as never,
        { reprocess: jest.fn() } as unknown as ThreatGraph,
        telegramConfig(),
      );
      await idle.reconcileOnStartup();
      expect(logSpy).not.toHaveBeenCalled();
      expect(debugSpy).toHaveBeenCalledWith(
        expect.stringContaining('"event":"reply_context_startup_reconcile"'),
      );
    });
  });
});
