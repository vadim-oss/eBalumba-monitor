import { Logger } from '@nestjs/common';
import {
  ProcessingStatus,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnderstandingDownstreamStage,
  UnderstandingRunStatus,
  LocationMentionRole,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { rawMessageRepositoryMock } from './testing/raw-message-repository.fixture';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { FAILED_RETRY_MAX } from './retry-policy';
import {
  FAILED_MESSAGE_RETRY_BATCH_SIZE,
  FailedMessageRetryService,
} from './failed-message-retry.service';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { ProcessingState } from './state/processing-state';
import { buildProcessingLockForSpecs } from './testing/processing-lock.fixture';
import { ThreatGraph } from './threat.graph';
import { threatGraphFromParts } from './testing/threat-graph.fixture';

const INTERVAL_MS = 10_000;
const START = new Date('2026-09-16T12:00:00.000Z');

function raw(overrides: Partial<RawMessage> = {}): RawMessage {
  return {
    id: overrides.id ?? 'raw-1',
    processingStatus: ProcessingStatus.FAILED,
    retryCount: 1,
    nextRetryAt: null,
    createdAt: new Date('2026-09-16T11:00:00.000Z'),
    ...overrides,
  } as RawMessage;
}

function appConfig(): AppConfig {
  return {
    processing: {
      failedRetryIntervalMs: () => INTERVAL_MS,
    },
  } as unknown as AppConfig;
}

class DueFailedMessageStore {
  rows: RawMessage[] = [];
  getManyCalls = 0;
  lastStatus?: ProcessingStatus;
  lastMaxRetries?: number;
  lastNow?: Date;
  lastTake?: number;
  lastOrder: Array<[string, string, string?]> = [];

  createQueryBuilder(_alias: string) {
    const order: Array<[string, string, string?]> = [];
    const qb = {
      where: (_sql: string, params: { status: ProcessingStatus }) => {
        this.lastStatus = params.status;
        return qb;
      },
      andWhere: (
        _sql: string,
        params?: { maxRetries?: number; now?: Date },
      ) => {
        if (params?.maxRetries != null) {
          this.lastMaxRetries = params.maxRetries;
        }
        if (params?.now instanceof Date) {
          this.lastNow = params.now;
        }
        return qb;
      },
      orderBy: (column: string, direction: string, nulls?: string) => {
        order.push([column, direction, nulls]);
        this.lastOrder = order;
        return qb;
      },
      addOrderBy: (column: string, direction: string) => {
        order.push([column, direction]);
        this.lastOrder = order;
        return qb;
      },
      take: (size: number) => {
        this.lastTake = size;
        return qb;
      },
      getMany: async () => {
        this.getManyCalls += 1;
        const now = this.lastNow ?? new Date();
        const maxRetries = this.lastMaxRetries ?? FAILED_RETRY_MAX;
        return this.rows
          .filter(
            (message) => message.processingStatus === ProcessingStatus.FAILED,
          )
          .filter((message) => message.retryCount < maxRetries)
          .filter(
            (message) =>
              message.nextRetryAt == null ||
              message.nextRetryAt.getTime() <= now.getTime(),
          )
          .sort((left, right) => {
            const leftTime =
              left.nextRetryAt?.getTime() ?? Number.NEGATIVE_INFINITY;
            const rightTime =
              right.nextRetryAt?.getTime() ?? Number.NEGATIVE_INFINITY;
            if (leftTime !== rightTime) {
              return leftTime - rightTime;
            }
            return (
              (left.createdAt?.getTime() ?? 0) -
              (right.createdAt?.getTime() ?? 0)
            );
          })
          .slice(0, this.lastTake ?? FAILED_MESSAGE_RETRY_BATCH_SIZE);
      },
    };
    return qb;
  }
}

function retryGraph(
  message: RawMessage,
  aggregate: jest.Mock,
  lock = buildProcessingLockForSpecs(),
): ThreatGraph {
  const currentRun = {
    id: 'run-completed',
    status: UnderstandingRunStatus.COMPLETED,
    resolvedClaims: [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_WIND,
        locationMention: {
          text: 'port aldin',
          start: 18,
          end: 28,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: 'state-southport',
          communityId: 'community-port-aldin',
          settlementId: null,
        },
        evidenceText: 'High winds toward Port Aldin',
        locationConfidence: 0.9,
        threatConfidence: 0.88,
        relationConfidence: 0.9,
        totalConfidence: 0.8,
        reasoningSummary: 'deterministic',
        movementDirection: null,
      },
    ],
    rejectedClaims: [],
    claimsNeedLlm: false,
    claimsLinkReason: '',
    llmProvider: null,
    currentMessageSnapshot: {
      normalizedText: 'high winds toward port aldin',
      textHash: 'h',
    },
    downstreamStage: UnderstandingDownstreamStage.AGGREGATION,
    downstreamError: { message: 'aggregation down' },
  } as MessageUnderstandingRun;
  const signal = Object.assign(new Signal(), {
    id: 's1',
    rawMessageId: message.id,
    kind: SignalKind.THREAT,
    threatType: ThreatType.STORM_WIND,
    stateIds: ['state-southport'],
    communityIds: ['community-port-aldin'],
    settlementIds: [],
    totalConfidence: 0.8,
    resolutionMethod: ResolutionMethod.RULE,
    retractedAt: null,
  });
  const graph = threatGraphFromParts({
    logger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
    processingLock: lock,
    messageUnderstanding: {
      findCurrentRun: async () => currentRun,
      recordFromState: jest.fn(),
      clearDownstreamFailure: jest.fn(),
    },
    signals: {
      persistFromState: jest.fn(),
      findByRawMessageId: async () => [signal],
    },
    aggregation: { aggregate },
    sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
    rawMessages: rawMessageRepositoryMock(message),
  });
  return graph;
}

describe('FailedMessageRetryService', () => {
  const services: FailedMessageRetryService[] = [];
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    while (services.length > 0) {
      services.pop()?.onModuleDestroy();
    }
    logSpy.mockRestore();
    errorSpy.mockRestore();
    jest.useRealTimers();
  });

  function createService(
    store: DueFailedMessageStore,
    graph: Pick<ThreatGraph, 'retryFailed'> | ThreatGraph,
    lifecycle: { reprocessReplyChildren: jest.Mock } = {
      reprocessReplyChildren: jest.fn().mockResolvedValue(undefined),
    },
  ): FailedMessageRetryService {
    const service = new FailedMessageRetryService(
      store as never,
      graph as ThreatGraph,
      appConfig(),
      lifecycle as never,
    );
    services.push(service);
    return service;
  }

  /** Starts the worker and lets its startup pass finish (Jest mock timers). */
  async function startAndSettle(
    service: FailedMessageRetryService,
  ): Promise<void> {
    await service.start();
    await jest.advanceTimersByTimeAsync(0);
  }

  it('does not wait for the startup pass before reporting started', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    const store = new DueFailedMessageStore();
    store.rows = [raw({ id: 'slow' })];
    let release!: () => void;
    const retryFailed = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const service = createService(store, { retryFailed });

    await expect(service.start()).resolves.toBe(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(retryFailed).toHaveBeenCalledTimes(1);
    release();
    await jest.advanceTimersByTimeAsync(0);
  });

  it('retries due FAILED messages on startup', async () => {
    const store = new DueFailedMessageStore();
    const due = raw({ id: 'due' });
    const later = raw({
      id: 'later',
      nextRetryAt: new Date(START.getTime() + 60_000),
    });
    store.rows = [due, later];
    const retryFailed = jest.fn(async (message: RawMessage) => {
      message.processingStatus = ProcessingStatus.PROCESSED;
      return { scope: 'full' as const, state: new ProcessingState(message) };
    });
    const service = createService(store, { retryFailed });
    jest.useFakeTimers();
    jest.setSystemTime(START);

    await startAndSettle(service);

    expect(store.lastStatus).toBe(ProcessingStatus.FAILED);
    expect(store.lastMaxRetries).toBe(FAILED_RETRY_MAX);
    expect(store.lastTake).toBe(FAILED_MESSAGE_RETRY_BATCH_SIZE);
    expect(store.lastOrder).toEqual([
      ['message.publishedAt', 'DESC', 'NULLS LAST'],
      ['message.createdAt', 'DESC'],
    ]);
    expect(retryFailed).toHaveBeenCalledTimes(1);
    expect(retryFailed).toHaveBeenCalledWith(due);
    expect(due.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('notifies reply descendants after a successful FAILED retry', async () => {
    const store = new DueFailedMessageStore();
    const due = raw({ id: 'due' });
    store.rows = [due];
    const retryFailed = jest.fn(async (message: RawMessage) => {
      message.processingStatus = ProcessingStatus.PROCESSED;
      return { scope: 'full' as const, state: new ProcessingState(message) };
    });
    const lifecycle = {
      reprocessReplyChildren: jest.fn().mockResolvedValue(undefined),
    };
    const service = createService(store, { retryFailed }, lifecycle);
    await expect(service.reconcileFailedMessages()).resolves.toEqual({
      retried: 1,
      skipped: 0,
    });
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledWith(
      due,
      expect.any(Set),
    );
  });

  it('leaves reply descendants alone after a downstream-only retry', async () => {
    const store = new DueFailedMessageStore();
    const due = raw({ id: 'due' });
    store.rows = [due];
    const retryFailed = jest.fn(async (message: RawMessage) => {
      message.processingStatus = ProcessingStatus.PROCESSED;
      return {
        scope: 'downstream' as const,
        state: new ProcessingState(message),
      };
    });
    const lifecycle = {
      reprocessReplyChildren: jest.fn().mockResolvedValue(undefined),
    };
    const service = createService(store, { retryFailed }, lifecycle);
    await expect(service.reconcileFailedMessages()).resolves.toEqual({
      retried: 1,
      skipped: 0,
    });
    expect(lifecycle.reprocessReplyChildren).not.toHaveBeenCalled();
  });

  it('keeps a successful retry when descendant notify fails', async () => {
    const store = new DueFailedMessageStore();
    const due = raw({ id: 'due' });
    store.rows = [due];
    const retryFailed = jest.fn(async (message: RawMessage) => {
      message.processingStatus = ProcessingStatus.PROCESSED;
      return { scope: 'full' as const, state: new ProcessingState(message) };
    });
    const lifecycle = {
      reprocessReplyChildren: jest
        .fn()
        .mockRejectedValue(new Error('child boom')),
    };
    const service = createService(store, { retryFailed }, lifecycle);
    await expect(service.reconcileFailedMessages()).resolves.toEqual({
      retried: 1,
      skipped: 0,
    });
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
  });

  it('picks up a FAILED message that appears after startup on the next tick', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    const store = new DueFailedMessageStore();
    const retryFailed = jest.fn();
    const service = createService(store, { retryFailed });

    await startAndSettle(service);
    expect(retryFailed).not.toHaveBeenCalled();

    store.rows.push(raw({ id: 'after-start' }));
    await jest.advanceTimersByTimeAsync(INTERVAL_MS);

    expect(retryFailed).toHaveBeenCalledTimes(1);
    expect(retryFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'after-start' }),
    );
  });

  it('retries a message after its future nextRetryAt becomes due', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    const store = new DueFailedMessageStore();
    const pending = raw({
      id: 'pending',
      nextRetryAt: new Date(START.getTime() + 5_000),
    });
    store.rows = [pending];
    const retryFailed = jest.fn();
    const service = createService(store, { retryFailed });

    await startAndSettle(service);
    expect(retryFailed).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(retryFailed).toHaveBeenCalledTimes(1);
    expect(retryFailed).toHaveBeenCalledWith(pending);
  });

  it('does not run two timer ticks in parallel', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    const store = new DueFailedMessageStore();
    let release!: () => void;
    let started!: () => void;
    const startedAt = new Promise<void>((resolve) => {
      started = resolve;
    });
    const retryFailed = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          started();
          release = resolve;
        }),
    );
    const service = createService(store, { retryFailed });

    await startAndSettle(service);
    expect(retryFailed).not.toHaveBeenCalled();

    store.rows = [raw({ id: 'due' })];
    jest.advanceTimersByTime(INTERVAL_MS);
    await startedAt;
    expect(retryFailed).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(INTERVAL_MS);
    await Promise.resolve();
    expect(retryFailed).toHaveBeenCalledTimes(1);

    release();
    await Promise.resolve();
    expect(retryFailed).toHaveBeenCalledTimes(1);
  });

  it('does not start new ticks after OnModuleDestroy', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(START);
    const store = new DueFailedMessageStore();
    const retryFailed = jest.fn();
    const service = createService(store, { retryFailed });

    await startAndSettle(service);
    expect(store.getManyCalls).toBe(1);
    service.onModuleDestroy();
    store.rows.push(raw({ id: 'too-late' }));
    await jest.advanceTimersByTimeAsync(30_000);

    expect(store.getManyCalls).toBe(1);
    expect(retryFailed).not.toHaveBeenCalled();
  });

  it('runs downstream once when two service instances select the same row', async () => {
    const message = raw({
      id: 'shared',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    });
    const storeA = new DueFailedMessageStore();
    const storeB = new DueFailedMessageStore();
    storeA.rows = [message];
    storeB.rows = [message];
    const aggregate = jest.fn(async () => [
      { event: { id: 'event-1', version: 1 } as ThreatEvent, created: true },
    ]);
    const lock = buildProcessingLockForSpecs();
    const graph = retryGraph(message, aggregate, lock);
    const first = createService(storeA, graph);
    const second = createService(storeB, graph);

    await Promise.all([
      first.reconcileFailedMessages(),
      second.reconcileFailedMessages(),
    ]);

    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(message.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('does not select a message with retryCount=8', async () => {
    const store = new DueFailedMessageStore();
    store.rows = [raw({ id: 'exhausted', retryCount: 8 })];
    const retryFailed = jest.fn();
    const service = createService(store, { retryFailed });

    await expect(service.reconcileFailedMessages()).resolves.toEqual({
      retried: 0,
      skipped: 0,
    });
    expect(store.lastMaxRetries).toBe(8);
    expect(retryFailed).not.toHaveBeenCalled();
  });
});
