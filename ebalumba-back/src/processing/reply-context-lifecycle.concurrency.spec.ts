import { ProcessingStatus } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { buildProcessingLockForSpecs } from './testing/processing-lock.fixture';
import { ReplyContextLifecycleService } from './reply-context-lifecycle.service';
import { HAS_REPLY_DESCENDANT_SQL } from './reply-context-lifecycle.sql';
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

function raw(overrides: Partial<RawMessage>): RawMessage {
  return {
    id: overrides.id ?? 'raw',
    sourceId: 'source-1',
    externalMessageId: 'ctx-001',
    replyToExternalMessageId: null,
    text: 'Tornado heading to Port Aldin',
    publishedAt: new Date('2026-09-15T10:00:00.000Z'),
    createdAt: new Date('2026-09-15T10:00:00.000Z'),
    processingStatus: ProcessingStatus.PENDING,
    ...overrides,
  } as RawMessage;
}

function createRepo(rows: RawMessage[]) {
  return {
    find: jest.fn(async (opts: { where?: Record<string, unknown> } = {}) => {
      const where = opts.where ?? {};
      return rows.filter((row) => {
        if (
          typeof where.sourceId === 'string' &&
          row.sourceId !== where.sourceId
        ) {
          return false;
        }
        if (
          typeof where.replyToExternalMessageId === 'string' &&
          row.replyToExternalMessageId !== where.replyToExternalMessageId
        ) {
          return false;
        }
        const statuses = whereStatuses(where.processingStatus);
        if (statuses) {
          return statuses.includes(row.processingStatus);
        }
        return true;
      });
    }),
    findOne: jest.fn(async (opts: { where?: Record<string, unknown> }) => {
      const where = opts.where ?? {};
      return (
        rows.find((row) => {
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
        return [];
      }
      const sourceId = String(params[0]);
      const parentExternalId = String(params[1]);
      if (sql === HAS_REPLY_DESCENDANT_SQL) {
        const found = rows.find(
          (row) =>
            row.sourceId === sourceId &&
            row.replyToExternalMessageId === parentExternalId,
        );
        return found ? [{ id: found.id }] : [];
      }
      const statuses = params[2] as ProcessingStatus[];
      const excluded = new Set(
        Array.isArray(params[6]) ? params[6].map((value) => String(value)) : [],
      );
      return rows.filter(
        (row) =>
          row.sourceId === sourceId &&
          row.replyToExternalMessageId === parentExternalId &&
          statuses.includes(row.processingStatus) &&
          !excluded.has(row.id),
      );
    }),
  };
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

describe('ReplyContextLifecycleService concurrency', () => {
  it('serializes overlapping child ingest and parent-arrival reprocess during backfill', async () => {
    const lock = buildProcessingLockForSpecs();
    const parent = raw({
      id: 'parent',
      externalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      text: 'Another one, same place',
      processingStatus: ProcessingStatus.PENDING,
    });
    const order: string[] = [];
    let overlapping = 0;
    let maxOverlapping = 0;
    let childHold: (() => void) | undefined;
    const childHolding = new Promise<void>((resolve) => {
      childHold = resolve;
    });
    let releaseChild: (() => void) | undefined;
    const childContinue = new Promise<void>((resolve) => {
      releaseChild = resolve;
    });

    const graph = {
      run: async (message: RawMessage) =>
        lock.withLock(message.id, async () => {
          overlapping += 1;
          maxOverlapping = Math.max(maxOverlapping, overlapping);
          order.push(`run:${message.id}:start`);
          message.processingStatus = ProcessingStatus.PROCESSING;
          childHold?.();
          await childContinue;
          message.processingStatus = ProcessingStatus.MISSING_REPLY_CONTEXT;
          order.push(`run:${message.id}:end`);
          overlapping -= 1;
        }),
      reprocess: async (message: RawMessage) =>
        lock.withLock(message.id, async () => {
          overlapping += 1;
          maxOverlapping = Math.max(maxOverlapping, overlapping);
          order.push(`reprocess:${message.id}:start`);
          message.processingStatus = ProcessingStatus.PROCESSED;
          order.push(`reprocess:${message.id}:end`);
          overlapping -= 1;
        }),
    };
    const service = new ReplyContextLifecycleService(
      createRepo([parent, child]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    const childIngest = graph.run(child);
    await childHolding;
    const parentArrival = service.reprocessReplyChildren(
      parent,
      new Set([parent.id]),
    );
    await new Promise((resolve) => setImmediate(resolve));
    releaseChild?.();
    await Promise.all([childIngest, parentArrival]);

    expect(maxOverlapping).toBe(1);
    expect(order).toEqual([
      'run:child:start',
      'run:child:end',
      'reprocess:child:start',
      'reprocess:child:end',
    ]);
    expect(child.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('does not start a parallel run when ingest, parent-arrival, and reconcile overlap', async () => {
    const lock = buildProcessingLockForSpecs();
    const parent = raw({
      id: 'parent',
      externalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const child = raw({
      id: 'child',
      externalMessageId: 'ctx-002',
      replyToExternalMessageId: 'ctx-001',
      text: 'Another one, same place',
      processingStatus: ProcessingStatus.MISSING_REPLY_CONTEXT,
    });
    let overlapping = 0;
    let maxOverlapping = 0;

    const graph = {
      reprocess: async (message: RawMessage) =>
        lock.withLock(message.id, async () => {
          overlapping += 1;
          maxOverlapping = Math.max(maxOverlapping, overlapping);
          await new Promise((resolve) => setImmediate(resolve));
          message.processingStatus = ProcessingStatus.PROCESSED;
          overlapping -= 1;
        }),
    };
    const service = new ReplyContextLifecycleService(
      createRepo([parent, child]) as never,
      graph as unknown as ThreatGraph,
      telegramConfig(),
    );

    await Promise.all([
      service.reprocessReplyChildren(parent, new Set([parent.id])),
      service.reconcilePendingReplyContexts(),
      lock.withLock(child.id, async () => {
        overlapping += 1;
        maxOverlapping = Math.max(maxOverlapping, overlapping);
        await new Promise((resolve) => setImmediate(resolve));
        overlapping -= 1;
      }),
    ]);

    expect(maxOverlapping).toBe(1);
    expect(child.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });
});
