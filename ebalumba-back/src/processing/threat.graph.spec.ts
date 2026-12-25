import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  MessageOrigin,
  ProcessingStatus,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatType,
  UnderstandingDownstreamStage,
  UnderstandingRunStatus,
} from '../common/enums';
import { threatGraphFromParts } from './testing/threat-graph.fixture';
import { DownstreamPublisher } from './downstream-publisher';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { rawMessageRepositoryMock } from './testing/raw-message-repository.fixture';
import { ProcessingState } from './state/processing-state';
import { buildProcessingLockForSpecs } from './testing/processing-lock.fixture';
import { ClaimLinkingNode } from './nodes/claim-linking.node';
import { AmbiguityResolutionNode } from './nodes/ambiguity-resolution.node';
import { ValidateNode } from './nodes/validate.node';
import { LocalRagContractViolation } from './local-rag-contract-violation';
import { LlmUnavailableError } from './llm-freshness';
import { LlmSkipReason } from './llm-skip-reason';
import { AiBudgetExceededError } from '../ai/providers/ai-provider.errors';

const PORT_ALDIN = 'community-port-aldin';

const passThroughLock = {
  withLock: async (_id: string, work: () => Promise<unknown>) => work(),
};

function emptyReplyChainLookup() {
  return {
    status: 'none' as const,
    chain: [],
    loadedDepth: 0,
    loadedMessages: 0,
    totalChars: 0,
    stopReason: 'ROOT' as const,
    truncated: false,
    missingAncestor: false,
  };
}

function missingReplyChainLookup() {
  return {
    status: 'missing' as const,
    chain: [],
    loadedDepth: 0,
    loadedMessages: 0,
    totalChars: 0,
    stopReason: 'MISSING' as const,
    truncated: false,
    missingAncestor: true,
  };
}

function resolvedReplyChainLookup() {
  return {
    status: 'resolved' as const,
    chain: [
      {
        rawMessageId: 'parent-id',
        externalMessageId: 'ctx-001',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY' as const,
        locationMentions: [],
      },
    ],
    loadedDepth: 1,
    loadedMessages: 1,
    totalChars: 'High winds toward Port Aldin'.length,
    stopReason: 'ROOT' as const,
    truncated: false,
    missingAncestor: false,
  };
}

function threatEvent(id: string): ThreatEvent {
  return { id, version: 2 } as ThreatEvent;
}

describe('ThreatGraph.retractSignals', () => {
  it('publishes one SSE update per changed ThreatEvent and skips aggregate(END)', async () => {
    const retractFromRawMessage = jest.fn(async () => [
      threatEvent('event-1'),
      threatEvent('event-1'),
      threatEvent('event-2'),
    ]);
    const aggregate = jest.fn();
    const publishThreatUpdated = jest.fn();
    const graph = threatGraphFromParts({
      retraction: { retractFromRawMessage },
      aggregation: { aggregate },
      sse: { publishThreatUpdated },
      logger: { log: jest.fn(), error: jest.fn() },
    });

    await graph.retractSignals(
      { id: 'raw-1' } as RawMessage,
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );

    expect(retractFromRawMessage).toHaveBeenCalledWith(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );
    expect(aggregate).not.toHaveBeenCalled();
    expect(publishThreatUpdated).toHaveBeenCalledTimes(2);
    expect(publishThreatUpdated).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'event-1' }),
    );
    expect(publishThreatUpdated).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'event-2' }),
    );
  });

  it('logs an SSE publish failure without failing the retraction', async () => {
    const logger = { log: jest.fn(), error: jest.fn() };
    const graph = threatGraphFromParts({
      retraction: {
        retractFromRawMessage: jest.fn(async () => [threatEvent('event-1')]),
      },
      sse: {
        publishThreatUpdated: jest.fn(async () => {
          throw new Error('sse down');
        }),
      },
      logger,
    });

    await expect(
      graph.retractSignals(
        { id: 'raw-1' } as RawMessage,
        SignalRetractionReason.SOURCE_MESSAGE_EDITED,
      ),
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('source_message_retract_publish_failed'),
    );
  });

  it('does not republish when a repeated retract changes nothing', async () => {
    const retractFromRawMessage = jest
      .fn()
      .mockResolvedValueOnce([threatEvent('event-1')])
      .mockResolvedValueOnce([]);
    const publishThreatUpdated = jest.fn();
    const graph = threatGraphFromParts({
      retraction: { retractFromRawMessage },
      sse: { publishThreatUpdated },
      logger: { log: jest.fn(), error: jest.fn() },
    });
    const raw = { id: 'raw-1' } as RawMessage;
    await graph.retractSignals(
      raw,
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );
    await graph.retractSignals(
      raw,
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );
    expect(publishThreatUpdated).toHaveBeenCalledTimes(1);
  });
});

describe('ThreatGraph processing examples', () => {
  it('uses the deletion reason for actual source deletion', async () => {
    const retractFromRawMessage = jest.fn(async () => []);
    const graph = threatGraphFromParts({
      retraction: { retractFromRawMessage },
      rawMessages: { save: jest.fn() },
      logger: { log: jest.fn() },
    });
    const raw = { id: 'raw-1' } as RawMessage;
    await graph.retract(raw);
    expect(retractFromRawMessage).toHaveBeenCalledWith(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.SKIPPED);
  });

  it.each(['retract', 'retractSignals'] as const)(
    '%s waits for the processing lock held by a run of the same message',
    async (method) => {
      const order: string[] = [];
      const retractFromRawMessage = jest.fn(async () => {
        order.push('retract');
        return [];
      });
      const processingLock = buildProcessingLockForSpecs();
      const graph = threatGraphFromParts({
        retraction: { retractFromRawMessage },
        rawMessages: { save: jest.fn() },
        processingLock,
        logger: { log: jest.fn() },
      });
      let releaseRun!: () => void;
      const runHeld = processingLock.withLock('raw-1', async () => {
        order.push('run-start');
        await new Promise<void>((resolve) => {
          releaseRun = resolve;
        });
        order.push('run-end');
      });
      const raw = { id: 'raw-1' } as RawMessage;
      const retraction =
        method === 'retract'
          ? graph.retract(raw)
          : graph.retractSignals(
              raw,
              SignalRetractionReason.SOURCE_MESSAGE_EDITED,
            );
      await new Promise((resolve) => setImmediate(resolve));
      expect(retractFromRawMessage).not.toHaveBeenCalled();
      releaseRun();
      await Promise.all([runHeld, retraction]);
      expect(order).toEqual(['run-start', 'run-end', 'retract']);
    },
  );

  it('persists the signals and announces the aggregated event over SSE', async () => {
    const persistStarted = jest.fn();
    const sse = {
      publishInfoUpdated: jest.fn(),
      publishThreatUpdated: jest.fn(),
    };
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.resolved = [
            {
              index: 0,
              kind: SignalKind.THREAT,
              action: ThreatAction.START,
              threatType: ThreatType.STORM_WIND,
              location: {
                countryId: null,
                stateId: null,
                communityId: PORT_ALDIN,
                settlementId: null,
              },
              locationMention: {
                text: 'port aldin',
                start: 18,
                end: 28,
                role: LocationMentionRole.TARGET,
              },
            } as never,
          ];
          return state;
        },
      },
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: {
        persistFromState: async (state: ProcessingState) => {
          persistStarted();
          const signal = {
            id: 'sig-1',
            kind: SignalKind.THREAT,
            retractedAt: null,
          } as Signal;
          state.decision.signals = [signal];
          return [signal];
        },
      },
      aggregation: {
        aggregate: async () => [{ event: { id: 'evt-1' } as ThreatEvent }],
      },
      sse,
      rawMessages: rawMessageRepositoryMock(),
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-1';
          return { id: 'run-1' };
        },
      },
      processingLock: passThroughLock,
    });

    await graph.run({
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    expect(persistStarted).toHaveBeenCalled();
    expect(sse.publishThreatUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'evt-1' }),
    );
  });

  it('loads reply context after normalize and before extraction', async () => {
    const order: string[] = [];
    const beforeReply = {
      execute: (state: ProcessingState) => {
        order.push('pre');
        expect(state.reply.chain).toEqual([]);
        return state;
      },
    };
    const afterReply = {
      execute: (state: ProcessingState) => {
        order.push('parse');
        expect(state.reply.chain[0]?.externalMessageId).toBe('ctx-001');
        return state;
      },
    };
    const afterLlm = {
      execute: (state: ProcessingState) => {
        order.push('llm');
        expect(state.reply.chain[0]?.externalMessageId).toBe('ctx-001');
        return state;
      },
    };
    const loadReplyContextChain = jest.fn(async () => {
      order.push('reply');
      return resolvedReplyChainLookup();
    });
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: { loadReplyContextChain },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-1';
          return { id: 'run-1' };
        },
      },
      processingLock: passThroughLock,
      normalize: beforeReply,
      extract: afterReply,
      lookupAliases: {
        execute: async (state: ProcessingState) => afterReply.execute(state),
        lookupMentions: async () => [],
      },
      resolveLocation: {
        execute: async (state: ProcessingState) => afterReply.execute(state),
      },
      linkClaims: afterReply,
      llmClaimLinking: {
        execute: async (state: ProcessingState) => afterLlm.execute(state),
      },
      classify: afterLlm,
      confidence: afterLlm,
      ambiguityAgent: {
        execute: async (state: ProcessingState) => afterLlm.execute(state),
      },
      validate: afterLlm,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run({
      id: 'raw-2',
      text: 'Changed course toward Bayside',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);

    expect(order.indexOf('reply')).toBeGreaterThan(order.lastIndexOf('pre'));
    expect(order.indexOf('parse')).toBeGreaterThan(order.indexOf('reply'));
    expect(order.indexOf('llm')).toBeGreaterThan(order.indexOf('reply'));
    expect(loadReplyContextChain).toHaveBeenCalledTimes(1);
  });

  it('does not call the LLM agents after LOCAL_RAG is accepted, even with remaining ambiguous hits', async () => {
    const linkResolve = jest.fn();
    const ambiguityResolve = jest.fn();
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => resolvedReplyChainLookup(),
      },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-rag';
          return { id: 'run-rag' };
        },
      },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: {
        execute: async (state: ProcessingState) => state,
        lookupMentions: async () => [],
      },
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.needLlm = true;
          state.location.ambiguousHits = [
            { normalizedPhrase: 'port aldin', region: { id: 'a' } } as never,
            { normalizedPhrase: 'port aldin', region: { id: 'b' } } as never,
          ];
          return state;
        },
      },
      localRag: {
        execute: async (state: ProcessingState) => {
          state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
          state.rag.decision = RagShadowGateDecision.ACCEPTED_ACTIONABLE;
          state.claims.needLlm = false;
          return state;
        },
      },
      llmClaimLinking: new ClaimLinkingNode(
        { understand: linkResolve, resolve: linkResolve } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      classify: noop,
      confidence: noop,
      ambiguityAgent: new AmbiguityResolutionNode(
        { resolve: ambiguityResolve } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run({
      id: 'raw-rag',
      text: 'High winds toward Bayside',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);

    expect(linkResolve).not.toHaveBeenCalled();
    expect(ambiguityResolve).not.toHaveBeenCalled();
  });

  it('makes at most one claim-linking call and does not call AmbiguityAgent after it', async () => {
    const understand = jest.fn(async () => ({
      decision: MessageDecision.ACTIONABLE,
      messageClass: MessageClass.THREAT,
      decisionConfidence: 0.9,
      claims: [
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
            stateId: null,
            communityId: PORT_ALDIN,
            settlementId: null,
          },
          evidenceText: 'x',
          locationConfidence: 0.9,
          threatConfidence: 0.9,
          relationConfidence: 0.9,
          totalConfidence: 0.8,
          reasoningSummary: 'unified',
        },
      ],
      unknownMentions: [],
      evidence: 'unified',
    }));
    const ambiguityResolve = jest.fn();
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-unified';
          return { id: 'run-unified' };
        },
      },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: {
        execute: async (state: ProcessingState) => state,
        lookupMentions: async () => [],
      },
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.needLlm = true;
          state.location.ambiguousHits = [
            { normalizedPhrase: 'port aldin', region: { id: 'a' } } as never,
            { normalizedPhrase: 'port aldin', region: { id: 'b' } } as never,
          ];
          return state;
        },
      },
      localRag: {
        execute: async (state: ProcessingState) => state,
      },
      llmClaimLinking: new ClaimLinkingNode(
        { understand } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      classify: noop,
      confidence: noop,
      ambiguityAgent: new AmbiguityResolutionNode(
        { resolve: ambiguityResolve } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run({
      id: 'raw-unified',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);

    expect(understand).toHaveBeenCalledTimes(1);
    expect(ambiguityResolve).not.toHaveBeenCalled();
  });

  it('does not call AmbiguityAgent when there is no viable claim', async () => {
    const understand = jest.fn();
    const ambiguityResolve = jest.fn();
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-empty';
          return { id: 'run-empty' };
        },
      },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: {
        execute: async (state: ProcessingState) => state,
        lookupMentions: async () => [],
      },
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.resolved = [];
          state.claims.needLlm = false;
          state.location.ambiguousHits = [
            { normalizedPhrase: 'port aldin', region: { id: 'a' } } as never,
          ];
          return state;
        },
      },
      localRag: {
        execute: async (state: ProcessingState) => state,
      },
      llmClaimLinking: new ClaimLinkingNode(
        { understand } as never,
        {
          ai: { enabled: () => false },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      classify: noop,
      confidence: noop,
      ambiguityAgent: new AmbiguityResolutionNode(
        { resolve: ambiguityResolve } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run({
      id: 'raw-empty',
      text: 'unknown text without a claim',
      sourceId: 'source-1',
    } as RawMessage);

    expect(ambiguityResolve).not.toHaveBeenCalled();
  });

  it('fails retryably when LOCAL_RAG claims are corrupted after the gate', async () => {
    const persistFromState = jest.fn(async () => []);
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-contract';
      return { id: 'run-contract', status: UnderstandingRunStatus.COMPLETED };
    });
    const recordFailure = jest.fn(
      async (_raw: RawMessage, _error: unknown, _durationMs: number) =>
        undefined,
    );
    const raw = {
      id: 'raw-contract',
      text: 'Still heading toward Port Aldin',
      sourceId: 'source-1',
      processingStatus: ProcessingStatus.PENDING,
      retryCount: 0,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: { recordFromState, recordFailure },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: {
        execute: async (state: ProcessingState) => state,
        lookupMentions: async () => [],
      },
      resolveLocation: asyncNoop,
      linkClaims: noop,
      localRag: {
        execute: async (state: ProcessingState) => {
          state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
          state.claims.needLlm = false;
          state.claims.resolved = [{ index: 0, kind: 'THREAT' } as never];
          return state;
        },
      },
      llmClaimLinking: new ClaimLinkingNode(
        { resolve: jest.fn() } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      classify: noop,
      confidence: noop,
      ambiguityAgent: new AmbiguityResolutionNode(
        { resolve: jest.fn() } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as never,
      ),
      validate: new ValidateNode(),
      signals: { persistFromState },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await expect(graph.run(raw)).rejects.toThrow(
      /LOCAL_RAG_CONTRACT_VIOLATION|Threat pipeline failed/,
    );
    expect(persistFromState).not.toHaveBeenCalled();
    expect(recordFromState).not.toHaveBeenCalled();
    expect(recordFailure).toHaveBeenCalledTimes(1);
    const failureError = recordFailure.mock.calls[0]?.[1];
    expect(failureError).toBeInstanceOf(LocalRagContractViolation);
    expect(raw.processingStatus).toBe(ProcessingStatus.FAILED);
    expect(raw.nextRetryAt).toBeInstanceOf(Date);
  });

  it('marks a reply child MISSING_REPLY_CONTEXT when the parent is absent', async () => {
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-missing';
      return { id: 'run-missing' };
    });
    const persistFromState = jest.fn(async () => []);
    const raw = {
      id: 'raw-child',
      text: 'Changed course toward Bayside',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PENDING,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => missingReplyChainLookup(),
      },
      messageUnderstanding: { recordFromState },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: noop,
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: { persistFromState },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run(raw);

    expect(recordFromState).toHaveBeenCalledWith(
      expect.objectContaining({
        reply: expect.objectContaining({ parentStatus: 'missing' }) as unknown,
      }),
      expect.objectContaining({ status: 'MISSING_REPLY_CONTEXT' }),
    );
    expect(persistFromState).toHaveBeenCalled();
    expect(raw.processingStatus).toBe(ProcessingStatus.MISSING_REPLY_CONTEXT);
  });

  it('keeps a partial chain when a later ancestor is missing', async () => {
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-partial';
      return { id: 'run-partial' };
    });
    const raw = {
      id: 'raw-c',
      text: 'Now toward Sandmere',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-b',
      processingStatus: ProcessingStatus.PENDING,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => ({
          status: 'resolved' as const,
          chain: [
            {
              rawMessageId: 'raw-b',
              externalMessageId: 'ctx-b',
              text: 'Changed course toward Bayside',
              publishedAt: new Date('2026-09-15T10:01:00.000Z'),
              depth: 1,
              relation: 'REPLY' as const,
              locationMentions: [],
            },
          ],
          loadedDepth: 1,
          loadedMessages: 1,
          totalChars: 'Changed course toward Bayside'.length,
          stopReason: 'MISSING' as const,
          truncated: false,
          missingAncestor: true,
        }),
      },
      messageUnderstanding: { recordFromState },
      processingLock: passThroughLock,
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
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run(raw);

    expect(recordFromState).toHaveBeenCalledWith(
      expect.objectContaining({
        reply: expect.objectContaining({
          parentStatus: 'resolved',
          missingAncestor: true,
          stopReason: 'MISSING',
          chain: [
            expect.objectContaining({
              rawMessageId: 'raw-b',
              depth: 1,
            }),
          ],
        }) as unknown,
      }),
      expect.objectContaining({ status: UnderstandingRunStatus.COMPLETED }),
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('loads A and B when C is reprocessed after the missing ancestor arrives', async () => {
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-complete-chain';
      return { id: 'run-complete-chain' };
    });
    const raw = {
      id: 'raw-c',
      text: 'Now toward Sandmere',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-b',
      processingStatus: ProcessingStatus.PROCESSED,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => ({
          status: 'resolved' as const,
          chain: [
            {
              rawMessageId: 'raw-b',
              externalMessageId: 'ctx-b',
              text: 'Changed course toward Bayside',
              publishedAt: new Date('2026-09-15T10:01:00.000Z'),
              depth: 1,
              relation: 'REPLY' as const,
              locationMentions: [],
            },
            {
              rawMessageId: 'raw-a',
              externalMessageId: 'ctx-a',
              text: 'High winds toward Port Aldin',
              publishedAt: new Date('2026-09-15T10:00:00.000Z'),
              depth: 2,
              relation: 'REPLY' as const,
              locationMentions: [],
            },
          ],
          loadedDepth: 2,
          loadedMessages: 2,
          totalChars:
            'Changed course toward Bayside'.length +
            'High winds toward Port Aldin'.length,
          stopReason: 'ROOT' as const,
          truncated: false,
          missingAncestor: false,
        }),
      },
      messageUnderstanding: { recordFromState },
      processingLock: passThroughLock,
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
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run(raw);

    expect(recordFromState).toHaveBeenCalledWith(
      expect.objectContaining({
        reply: expect.objectContaining({
          parentStatus: 'resolved',
          missingAncestor: false,
          chain: [
            expect.objectContaining({ rawMessageId: 'raw-b', depth: 1 }),
            expect.objectContaining({ rawMessageId: 'raw-a', depth: 2 }),
          ],
        }) as unknown,
      }),
      expect.objectContaining({ status: UnderstandingRunStatus.COMPLETED }),
    );
  });

  it('records an understanding run when no Signal is persisted', async () => {
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-zero';
      return { id: 'run-zero' };
    });
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: { recordFromState },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: noop,
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run({
      id: 'raw-ad',
      text: '50% off delivery',
      sourceId: 'source-1',
    } as RawMessage);

    expect(recordFromState).toHaveBeenCalledTimes(1);
  });

  it('completes a self-contained child even when the parent is missing', async () => {
    const loadReplyContextChain = jest.fn(async () =>
      missingReplyChainLookup(),
    );
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-complete';
      return { id: 'run-complete' };
    });
    const raw = {
      id: 'raw-child',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PENDING,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: loadReplyContextChain,
      },
      messageUnderstanding: { recordFromState, recordFailure: jest.fn() },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.resolved = [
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
              locationSource: ClaimLocationSource.CURRENT,
              contextRelation: ClaimContextRelation.NONE,
              mentionedModels: [],
            },
          ];
          return state;
        },
      },
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run(raw);

    expect(loadReplyContextChain).toHaveBeenCalledTimes(1);
    expect(recordFromState).toHaveBeenCalledWith(
      expect.objectContaining({
        reply: expect.objectContaining({
          parentStatus: 'missing',
          chain: [],
        }) as unknown,
        claims: expect.objectContaining({ needLlm: false }) as unknown,
      }),
      expect.objectContaining({ status: UnderstandingRunStatus.COMPLETED }),
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });

  it('keeps the COMPLETED understanding run when aggregation fails', async () => {
    const currentRun = {
      id: 'run-completed',
      status: UnderstandingRunStatus.COMPLETED,
      resolvedClaims: [{ threatType: ThreatType.STORM_WIND }] as Array<{
        threatType: ThreatType | null;
      }>,
      downstreamStage: null as UnderstandingDownstreamStage | null,
      downstreamError: null as unknown,
    };
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = currentRun.id;
      currentRun.resolvedClaims = state.claims.resolved;
      return currentRun;
    });
    const recordFailure = jest.fn();
    const recordDownstreamFailure = jest.fn(
      async (
        runId: string,
        stage: UnderstandingDownstreamStage,
        error: unknown,
      ) => {
        expect(runId).toBe(currentRun.id);
        currentRun.downstreamStage = stage;
        currentRun.downstreamError = error;
      },
    );
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: {
        recordFromState,
        recordFailure,
        recordDownstreamFailure,
      },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.resolved = [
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
              locationSource: ClaimLocationSource.CURRENT,
              contextRelation: ClaimContextRelation.NONE,
              mentionedModels: [],
            },
          ];
          return state;
        },
      },
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: {
        persistFromState: async () => [
          Object.assign(new Signal(), {
            id: 's1',
            kind: SignalKind.THREAT,
            threatType: ThreatType.STORM_WIND,
            stateIds: ['state-southport'],
            communityIds: [PORT_ALDIN],
            settlementIds: [],
            totalConfidence: 0.8,
            resolutionMethod: ResolutionMethod.RULE,
          }),
        ],
      },
      aggregation: {
        aggregate: async () => {
          throw new Error('aggregation down');
        },
      },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    const raw = {
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
      processingStatus: ProcessingStatus.PENDING,
      retryCount: 0,
    } as RawMessage;

    await expect(graph.run(raw)).rejects.toThrow('aggregation down');

    expect(recordFailure).not.toHaveBeenCalled();
    expect(recordDownstreamFailure).toHaveBeenCalledWith(
      'run-completed',
      UnderstandingDownstreamStage.AGGREGATION,
      expect.any(Error),
    );
    expect(currentRun.status).toBe(UnderstandingRunStatus.COMPLETED);
    expect(currentRun.resolvedClaims).toHaveLength(1);
    expect(currentRun.downstreamStage).toBe(
      UnderstandingDownstreamStage.AGGREGATION,
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.FAILED);
    expect(raw.retryCount).toBe(1);
  });

  it('marks an anaphoric child MISSING_REPLY_CONTEXT when the parent is absent', async () => {
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-anaphora';
      return { id: 'run-anaphora' };
    });
    const raw = {
      id: 'raw-child',
      text: 'Another one heading the same way',
      sourceId: 'source-1',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PENDING,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => missingReplyChainLookup(),
      },
      messageUnderstanding: { recordFromState },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: noop,
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });

    await graph.run(raw);

    expect(recordFromState).toHaveBeenCalledWith(
      expect.objectContaining({
        reply: expect.objectContaining({ parentStatus: 'missing' }) as unknown,
      }),
      expect.objectContaining({
        status: UnderstandingRunStatus.MISSING_REPLY_CONTEXT,
      }),
    );
    expect(raw.processingStatus).toBe(ProcessingStatus.MISSING_REPLY_CONTEXT);
  });

  it('does not start a second run while the first still holds the rawMessage lock', async () => {
    const lock = buildProcessingLockForSpecs();
    const order: string[] = [];
    let overlapping = 0;
    let maxOverlapping = 0;
    let holdSource: (() => void) | undefined;
    const sourcing = new Promise<void>((resolve) => {
      holdSource = resolve;
    });
    let releaseSource: (() => void) | undefined;
    const continueSource = new Promise<void>((resolve) => {
      releaseSource = resolve;
    });
    const raw = {
      id: 'raw-1',
      text: 'High winds toward Port Aldin',
      sourceId: 'source-1',
      processingStatus: ProcessingStatus.PENDING,
    } as RawMessage;
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const loadReplyContextChain = jest.fn(async () => emptyReplyChainLookup());
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn() },
      sources: {
        findById: async () => {
          overlapping += 1;
          maxOverlapping = Math.max(maxOverlapping, overlapping);
          order.push('source');
          holdSource?.();
          await continueSource;
          overlapping -= 1;
          return { trustWeight: 0.8, defaultRegionId: null };
        },
      },
      rawMessageContext: { loadReplyContextChain },
      messageUnderstanding: {
        recordFromState: async (state: ProcessingState) => {
          state.message.runId = 'run-1';
          return { id: 'run-1' };
        },
      },
      processingLock: lock,
      normalize: noop,
      extract: noop,
      lookupAliases: asyncNoop,
      resolveLocation: asyncNoop,
      linkClaims: noop,
      llmClaimLinking: asyncNoop,
      classify: noop,
      confidence: noop,
      ambiguityAgent: asyncNoop,
      validate: noop,
      signals: { persistFromState: async () => [] },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: {
        update: jest.fn(async () => undefined),
        save: jest.fn(async (value: RawMessage) => value),
      },
    });

    const first = graph.run(raw);
    await sourcing;
    const second = graph.run(raw);
    await new Promise((resolve) => setImmediate(resolve));
    expect(order).toEqual(['source']);
    expect(loadReplyContextChain).not.toHaveBeenCalled();
    releaseSource?.();
    await Promise.all([first, second]);
    expect(maxOverlapping).toBe(1);
    expect(order).toEqual(['source', 'source']);
    expect(loadReplyContextChain).not.toHaveBeenCalled();
  });
});

describe('ThreatGraph when the LLM is needed but gives no answer', () => {
  const THIRTY_MINUTES = 30 * 60_000;

  function graphFor(input: { understand: jest.Mock; aiEnabled?: boolean }) {
    const persistFromState = jest.fn(async () => []);
    const recordFromState = jest.fn(async (state: ProcessingState) => {
      state.message.runId = 'run-llm';
      return { id: 'run-llm', status: UnderstandingRunStatus.COMPLETED };
    });
    const recordFailure = jest.fn(async () => undefined);
    const noop = { execute: (state: ProcessingState) => state };
    const asyncNoop = { execute: async (state: ProcessingState) => state };
    const appConfig = {
      ai: { enabled: () => input.aiEnabled !== false },
      processing: { maxMessageAgeMs: () => THIRTY_MINUTES },
    };
    const graph = threatGraphFromParts({
      logger: { log: jest.fn(), error: jest.fn(), warn: jest.fn() },
      sources: {
        findById: async () => ({ trustWeight: 0.8, defaultRegionId: null }),
      },
      rawMessageContext: {
        loadReplyContextChain: async () => emptyReplyChainLookup(),
      },
      messageUnderstanding: { recordFromState, recordFailure },
      processingLock: passThroughLock,
      normalize: noop,
      extract: noop,
      lookupAliases: {
        execute: async (state: ProcessingState) => state,
        lookupMentions: async () => [],
      },
      resolveLocation: asyncNoop,
      linkClaims: {
        execute: (state: ProcessingState) => {
          state.claims.needLlm = true;
          return state;
        },
      },
      llmClaimLinking: new ClaimLinkingNode(
        { understand: input.understand } as never,
        appConfig as never,
      ),
      classify: noop,
      confidence: noop,
      ambiguityAgent: new AmbiguityResolutionNode(
        { resolve: jest.fn() } as never,
        appConfig as never,
      ),
      validate: new ValidateNode(),
      signals: { persistFromState },
      aggregation: { aggregate: async () => [] },
      sse: { publishInfoUpdated: jest.fn(), publishThreatUpdated: jest.fn() },
      rawMessages: rawMessageRepositoryMock(),
    });
    return { graph, persistFromState, recordFromState, recordFailure };
  }

  function raw(publishedAt: Date): RawMessage {
    return {
      id: 'raw-llm',
      text: 'tornado in northern Northfield heading toward Eastmarch',
      sourceId: 'source-1',
      publishedAt,
      processingStatus: ProcessingStatus.PENDING,
      retryCount: 0,
    } as RawMessage;
  }

  it('fails the message for a retry instead of a silent DETERMINISTIC run', async () => {
    const { graph, persistFromState, recordFromState, recordFailure } =
      graphFor({
        understand: jest.fn(async () => {
          throw new AiBudgetExceededError();
        }),
      });
    const message = raw(new Date());

    await expect(graph.run(message)).rejects.toThrow(/llm_unavailable/);

    expect(recordFromState).not.toHaveBeenCalled();
    expect(persistFromState).not.toHaveBeenCalled();
    const [, error, , state] = recordFailure.mock.calls[0] as unknown as [
      RawMessage,
      LlmUnavailableError,
      number,
      ProcessingState,
    ];
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect(state.llm.skipReason).toBe(LlmSkipReason.AI_BUDGET_EXCEEDED);
    expect(message.processingStatus).toBe(ProcessingStatus.FAILED);
    expect(message.retryCount).toBe(1);
    expect(message.nextRetryAt).toBeInstanceOf(Date);
  });

  it('finishes a LIVE message older than the freshness window without the LLM and without a retry', async () => {
    const understand = jest.fn();
    const { graph, recordFromState, recordFailure } = graphFor({
      understand,
    });
    const message = raw(new Date(Date.now() - 2 * THIRTY_MINUTES));

    const state = await graph.run(message);

    expect(understand).not.toHaveBeenCalled();
    expect(recordFailure).not.toHaveBeenCalled();
    expect(recordFromState).toHaveBeenCalledTimes(1);
    expect(state.llm.skipReason).toBe(LlmSkipReason.STALE);
    expect(message.processingStatus).toBe(ProcessingStatus.PROCESSED);
    expect(message.nextRetryAt ?? null).toBeNull();
  });

  it('still calls the LLM for an old BULK message (replay, dev)', async () => {
    const understand = jest.fn(async () => ({
      decision: MessageDecision.UNRESOLVED,
      messageClass: MessageClass.UNCERTAIN,
      decisionConfidence: 0,
      claims: [],
      unknownMentions: [],
      evidence: '',
    }));
    const { graph } = graphFor({ understand });
    const message = {
      ...raw(new Date(Date.now() - 2 * THIRTY_MINUTES)),
      ingestOrigin: MessageOrigin.BULK,
    } as RawMessage;

    await graph.run(message);

    expect(understand).toHaveBeenCalledTimes(1);
  });

  it('does not retry when AI is disabled', async () => {
    const understand = jest.fn();
    const { graph, recordFailure } = graphFor({
      understand,
      aiEnabled: false,
    });
    const message = raw(new Date());

    const state = await graph.run(message);

    expect(recordFailure).not.toHaveBeenCalled();
    expect(state.llm.skipReason).toBe(LlmSkipReason.AI_DISABLED);
    expect(message.processingStatus).toBe(ProcessingStatus.PROCESSED);
  });
});

describe('ThreatGraph INFO aggregation', () => {
  it('routes INFO to InfoAggregationService and never ThreatEvent aggregation', async () => {
    const infoEvent = { id: 'info-1', version: 1 };
    const infoAggregate = jest.fn(async () => [
      { event: infoEvent, created: true },
    ]);
    const threatAggregate = jest.fn(async () => []);
    const publishInfoUpdated = jest.fn();
    const publishThreatUpdated = jest.fn();
    const publisher = new DownstreamPublisher(
      {} as never,
      { aggregate: threatAggregate } as never,
      { aggregate: infoAggregate } as never,
      { publishInfoUpdated, publishThreatUpdated } as never,
      {} as never,
      { recordFromState: jest.fn() } as never,
    );

    await publisher.aggregateAndAnnounce(
      {
        threatEvents: [],
        rawMessage: {
          id: 'raw-1',
          text: 'coastal flood watch issued',
          sourceId: 'source-1',
        } as RawMessage,
      } as unknown as ProcessingState,
      [
        {
          id: 's-info',
          kind: SignalKind.INFO,
          threatType: ThreatType.FLOOD_COASTAL,
          countryIds: ['country-arcadia'],
        } as Signal,
      ],
    );

    expect(infoAggregate).toHaveBeenCalledTimes(1);
    expect(threatAggregate).not.toHaveBeenCalled();
    expect(publishInfoUpdated).toHaveBeenCalledWith(infoEvent);
    expect(publishThreatUpdated).not.toHaveBeenCalled();
  });
});
