import {
  LocationMentionRole,
  ProcessingStatus,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatType,
  UnderstandingDownstreamStage,
  UnderstandingRunStatus,
} from '../common/enums';
import { ThreatGraph } from './threat.graph';
import { threatGraphFromParts } from './testing/threat-graph.fixture';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { rawMessageRepositoryMock } from './testing/raw-message-repository.fixture';
import { ProcessingState } from './state/processing-state';
import { buildProcessingLockForSpecs } from './testing/processing-lock.fixture';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { InvalidStoredRunError } from './restore-processing-state';

const PORT_ALDIN = 'community-port-aldin';

const passThroughLock = {
  withLock: async (_id: string, work: () => Promise<unknown>) => work(),
};

function rawMessage(overrides: Partial<RawMessage> = {}): RawMessage {
  return {
    id: 'raw-1',
    text: 'High winds toward Port Aldin',
    sourceId: 'source-1',
    processingStatus: ProcessingStatus.FAILED,
    retryCount: 1,
    nextRetryAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  } as RawMessage;
}

function completedRun(
  overrides: Partial<MessageUnderstandingRun> = {},
): MessageUnderstandingRun {
  return {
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
          communityId: PORT_ALDIN,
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
      textHash: 'hash',
    },
    downstreamStage: UnderstandingDownstreamStage.AGGREGATION,
    downstreamError: { message: 'aggregation down' },
    ...overrides,
  } as MessageUnderstandingRun;
}

function persistedSignal(): Signal {
  return Object.assign(new Signal(), {
    id: 's1',
    rawMessageId: 'raw-1',
    kind: SignalKind.THREAT,
    threatType: ThreatType.STORM_WIND,
    stateIds: ['state-southport'],
    communityIds: [PORT_ALDIN],
    settlementIds: [],
    totalConfidence: 0.8,
    resolutionMethod: ResolutionMethod.RULE,
    retractedAt: null,
  });
}

function pipelineGraph(overrides: Record<string, unknown> = {}): ThreatGraph {
  const noop = { execute: (state: ProcessingState) => state };
  const asyncNoop = { execute: async (state: ProcessingState) => state };
  const graph = threatGraphFromParts({
    logger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
    sources: {
      findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
    },
    rawMessageContext: {
      loadReplyContextChain: async () => ({
        status: 'none' as const,
        chain: [],
        loadedDepth: 0,
        loadedMessages: 0,
        totalChars: 0,
        stopReason: 'ROOT' as const,
        truncated: false,
        missingAncestor: false,
      }),
    },
    normalize: noop,
    extract: noop,
    lookupAliases: {
      execute: async (state: ProcessingState) => state,
      lookupMentions: async () => [],
    },
    resolveLocation: asyncNoop,
    linkClaims: noop,
    llmClaimLinking: asyncNoop,
    classify: noop,
    confidence: noop,
    ambiguityAgent: asyncNoop,
    validate: noop,
    sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
    retraction: { retractFromRawMessage: async () => [] },
    processingLock: passThroughLock,
    ...overrides,
  });
  return graph;
}

describe('ThreatGraph downstream retry', () => {
  it('retries aggregation from saved signals without a new understanding run', async () => {
    const raw = rawMessage();
    const currentRun = completedRun();
    const recordFromState = jest.fn();
    const clearDownstreamFailure = jest.fn(async () => {
      currentRun.downstreamStage = null;
      currentRun.downstreamError = null;
    });
    const persistFromState = jest.fn();
    const aggregate = jest.fn(async () => [
      { event: { id: 'event-1', version: 1 } as ThreatEvent, created: true },
    ]);
    const graph = pipelineGraph({
      messageUnderstanding: {
        findCurrentRun: async () => currentRun,
        recordFromState,
        recordFailure: jest.fn(),
        clearDownstreamFailure,
      },
      signals: {
        persistFromState,
        findByRawMessageId: async () => [persistedSignal()],
      },
      aggregation: { aggregate },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.retryFailed(raw, { ignoreBackoff: true });

    expect(recordFromState).not.toHaveBeenCalled();
    expect(persistFromState).not.toHaveBeenCalled();
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(clearDownstreamFailure).toHaveBeenCalledWith('run-completed');
    expect(currentRun.downstreamStage).toBeNull();
    expect(currentRun.downstreamError).toBeNull();
    expect(raw.processingStatus).toBe(ProcessingStatus.PROCESSED);
    expect(raw.retryCount).toBe(0);
    expect(raw.nextRetryAt).toBeNull();
  });

  it('serializes two parallel retries so aggregation runs once', async () => {
    const lock = buildProcessingLockForSpecs();
    const raw = rawMessage();
    const currentRun = completedRun();
    let overlapping = 0;
    let maxOverlapping = 0;
    const aggregate = jest.fn(async () => {
      overlapping += 1;
      maxOverlapping = Math.max(maxOverlapping, overlapping);
      await new Promise((resolve) => setImmediate(resolve));
      overlapping -= 1;
      return [
        { event: { id: 'event-1', version: 1 } as ThreatEvent, created: true },
      ];
    });
    const graph = pipelineGraph({
      processingLock: lock,
      messageUnderstanding: {
        findCurrentRun: async () => currentRun,
        recordFromState: jest.fn(),
        clearDownstreamFailure: jest.fn(),
      },
      signals: {
        persistFromState: jest.fn(),
        findByRawMessageId: async () => [persistedSignal()],
      },
      aggregation: { aggregate },
      rawMessages: rawMessageRepositoryMock(raw),
    });

    await Promise.all([
      graph.retryFailed(raw, { ignoreBackoff: true }),
      graph.retryFailed(raw, { ignoreBackoff: true }),
    ]);

    expect(maxOverlapping).toBe(1);
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(raw.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('does not mark RawMessage FAILED when SSE fails', async () => {
    const raw = rawMessage({ processingStatus: ProcessingStatus.PENDING });
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-completed';
      return { id: 'run-completed' };
    });
    const recordDownstreamFailure = jest.fn();
    const graph = pipelineGraph({
      messageUnderstanding: {
        recordFromState,
        recordFailure: jest.fn(),
        recordDownstreamFailure,
      },
      signals: {
        persistFromState: async () => [persistedSignal()],
      },
      aggregation: {
        aggregate: async () => [
          {
            event: { id: 'event-1', version: 2 } as ThreatEvent,
            created: true,
          },
        ],
      },
      sse: {
        publishInfoUpdated: jest.fn(),
        publishThreatUpdated: jest.fn(async () => {
          throw new Error('sse down');
        }),
      },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run(raw);

    expect(recordDownstreamFailure).toHaveBeenCalledWith(
      'run-completed',
      UnderstandingDownstreamStage.SSE,
      expect.any(Error),
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('retracts with REPROCESSED before a full retry', async () => {
    const raw = rawMessage();
    const retractFromRawMessage = jest.fn(async () => []);
    const graph = pipelineGraph({
      messageUnderstanding: {
        findCurrentRun: async () => null,
        recordFromState: jest.fn(),
        recordFailure: jest.fn(),
        clearDownstreamFailure: jest.fn(),
      },
      signals: {
        persistFromState: jest.fn(async () => []),
        findByRawMessageId: async () => [],
      },
      aggregation: { aggregate: jest.fn() },
      retraction: { retractFromRawMessage },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.retryFailed(raw, { ignoreBackoff: true });

    expect(retractFromRawMessage).toHaveBeenCalledWith(
      raw.id,
      SignalRetractionReason.REPROCESSED,
    );
  });

  it('records a failed run and schedules a full retry when the stored claims are invalid', async () => {
    const raw = rawMessage();
    const currentRun = completedRun({
      resolvedClaims: [{ kind: SignalKind.THREAT }],
    });
    const recordFailure = jest.fn();
    const persistFromState = jest.fn();
    const aggregate = jest.fn();
    const graph = pipelineGraph({
      messageUnderstanding: {
        findCurrentRun: async () => currentRun,
        recordFromState: jest.fn(),
        recordFailure,
        clearDownstreamFailure: jest.fn(),
      },
      signals: {
        persistFromState,
        findByRawMessageId: async () => [persistedSignal()],
      },
      aggregation: { aggregate },
      rawMessages: rawMessageRepositoryMock(),
    });

    await expect(
      graph.retryFailed(raw, { ignoreBackoff: true }),
    ).rejects.toThrow(/invalid resolved claim at index 0/);

    expect(recordFailure).toHaveBeenCalledWith(
      raw,
      expect.any(InvalidStoredRunError),
      expect.any(Number),
      undefined,
    );
    expect(persistFromState).not.toHaveBeenCalled();
    expect(aggregate).not.toHaveBeenCalled();
    expect(raw.processingStatus).toBe(ProcessingStatus.FAILED);
    expect(raw.retryCount).toBe(2);
    expect(raw.nextRetryAt).toBeInstanceOf(Date);
  });

  it('marks the message FAILED for a retry when the status write after publishing fails', async () => {
    const raw = rawMessage({
      processingStatus: ProcessingStatus.PENDING,
      retryCount: 0,
      nextRetryAt: null,
    });
    const recordDownstreamFailure = jest.fn();
    const rawMessages = rawMessageRepositoryMock();
    rawMessages.save.mockImplementationOnce(async () => {
      throw new Error('status write failed');
    });
    const graph = pipelineGraph({
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-completed';
          return { id: 'run-completed' };
        },
        recordFailure: jest.fn(),
        recordDownstreamFailure,
      },
      signals: {
        persistFromState: async () => [persistedSignal()],
      },
      aggregation: { aggregate: async () => [] },
      rawMessages,
    });

    await expect(graph.run(raw)).rejects.toThrow('status write failed');

    expect(recordDownstreamFailure).toHaveBeenCalledWith(
      'run-completed',
      UnderstandingDownstreamStage.SIGNAL_PERSIST,
      expect.any(Error),
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.FAILED);
    expect(raw.retryCount).toBe(1);
    expect(raw.nextRetryAt).toBeInstanceOf(Date);
    expect(rawMessages.save).toHaveBeenLastCalledWith(raw);
  });
});
