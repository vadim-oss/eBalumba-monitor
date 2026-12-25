import {
  ClaimContextRelation,
  ClaimLocationSource,
  ClaimRejectionReason,
  LocationMentionRole,
  ProcessingPath,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnderstandingDownstreamStage,
  UnderstandingRunStatus,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { MessageUnderstandingService } from './message-understanding.service';
import { ProcessingState } from './state/processing-state';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { LocationMentionRoleSource } from './claims/location-mention-roles';
import { hashReplyContextText } from './reply-context-chain';
import { LlmSkipReason } from './llm-skip-reason';

function rawMessage(): RawMessage {
  return {
    id: 'raw-1',
    sourceId: 'source-1',
    externalMessageId: 'ctx-002',
    text: '50% off delivery',
    textHash: 'hash-1',
    publishedAt: new Date('2026-09-15T10:00:00.000Z'),
  } as RawMessage;
}

function persistableClaim(): ResolvedClaim {
  return {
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
      stateId: 'state-1',
      communityId: 'community-1',
      settlementId: null,
    },
    evidenceText: 'high winds toward port aldin',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0.6,
    reasoningSummary: 'rule',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

function createRunRepo() {
  const rows: MessageUnderstandingRun[] = [];
  let seq = 0;
  const repo = {
    rows,
    create: jest.fn((value: Partial<MessageUnderstandingRun>) => ({
      ...value,
    })),
    save: jest.fn(async (value: MessageUnderstandingRun) => {
      if (!value.id) {
        value.id = `run-${++seq}`;
        value.createdAt = value.createdAt ?? new Date();
        rows.push(value);
        return value;
      }
      const index = rows.findIndex((row) => row.id === value.id);
      if (index >= 0) {
        rows[index] = value;
        return value;
      }
      rows.push(value);
      return value;
    }),
    findOne: jest.fn(
      async (opts: {
        where: { rawMessageId?: string; id?: string; supersededAt?: unknown };
      }) => {
        if (opts.where.id) {
          return rows.find((row) => row.id === opts.where.id) ?? null;
        }
        const matches = rows.filter((row) => {
          if (row.rawMessageId !== opts.where.rawMessageId) {
            return false;
          }
          return row.supersededAt == null;
        });
        matches.sort(
          (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
        );
        return matches[0] ?? null;
      },
    ),
  };
  return repo;
}

function createDataSource(repo: ReturnType<typeof createRunRepo>) {
  return {
    transaction: async <T>(
      work: (manager: {
        getRepository: () => typeof repo;
        query: (sql: string, params?: unknown[]) => Promise<unknown>;
      }) => Promise<T>,
    ) =>
      work({
        getRepository: () => repo,
        query: async () => [],
      }),
  };
}

describe('MessageUnderstandingService', () => {
  it('records a run even when no Signal-ready claims exist', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 12,
    });
    expect(run.status).toBe(UnderstandingRunStatus.COMPLETED);
    expect(run.processingPath).toBe(ProcessingPath.DETERMINISTIC);
    expect(run.resolvedClaims).toEqual([]);
    expect(run.rejectedClaims).toEqual([]);
    expect(run.resultSnapshot).toEqual([]);
    expect(run.llmProvider).toBeNull();
    expect(JSON.stringify(run)).not.toMatch(/thoughtSignature/i);
    expect(JSON.stringify(run)).not.toMatch(/api[_-]?key/i);
    expect(state.message.runId).toBe(run.id);
  });

  it('records why the LLM gave no answer', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const skipped = new ProcessingState(rawMessage());
    skipped.claims.needLlm = true;
    skipped.llm.skipReason = LlmSkipReason.AI_BUDGET_EXCEEDED;

    const run = await service.recordFromState(skipped, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 5,
    });

    expect(run.llmSkipReason).toBe('ai_budget_exceeded');
    expect(run.processingPath).toBe(ProcessingPath.DETERMINISTIC);
  });

  it('records the provider that answered, the fallback included', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.llm.used = true;
    state.llm.provider = 'openai';
    state.llm.model = 'gpt-5-mini';

    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 5,
    });

    expect(run.llmProvider).toBe('openai');
    expect(run.llmModel).toBe('gpt-5-mini');
  });

  it('records the resolution method, node durations and LLM request totals', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.decision.resolutionMethod = ResolutionMethod.LLM;
    state.timing.nodeDurations.push(
      { node: 'normalize', ms: 0.4 },
      { node: 'llmClaimLinking', ms: 1210.5 },
    );
    Object.assign(state.llm, {
      used: true,
      calls: 2,
      cacheHits: 1,
      fallbackUses: 1,
      budgetWaits: 1,
      budgetWaitMs: 1500.4,
      batchSize: 3,
    });

    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 1300,
    });

    expect(run).toMatchObject({
      resolutionMethod: ResolutionMethod.LLM,
      nodeDurationsMs: { normalize: 0.4, llmClaimLinking: 1210.5 },
      llmCalls: 2,
      llmCacheHits: 1,
      llmFallbackUses: 1,
      llmBudgetWaits: 1,
      llmBudgetWaitMs: 1500,
      llmBatchSize: 3,
    });
  });

  it('records LOCAL_RAG path and gate metadata without embeddings', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.rag.decision = RagShadowGateDecision.ACCEPTED_ACTIONABLE;
    state.rag.reasons = ['ok'];
    state.rag.corpusRevision = 3;
    state.rag.evaluatorVersion = '1';
    state.rag.gateConfigHash = 'cfg';
    state.rag.neighbors = [{ experienceId: 'n1', score: 0.98 }];
    state.rag.durationMs = 11;
    state.claims.resolved = [persistableClaim()];
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 40,
    });
    expect(run.processingPath).toBe(ProcessingPath.LOCAL_RAG);
    expect(run.ragGateDecision).toBe(RagShadowGateDecision.ACCEPTED_ACTIONABLE);
    expect(run.ragGateReasons).toEqual(['ok']);
    expect(run.ragCorpusRevision).toBe(3);
    expect(run.ragEvaluatorVersion).toBe('1');
    expect(run.ragGateConfigHash).toBe('cfg');
    expect(run.ragNeighbors).toEqual([{ experienceId: 'n1', score: 0.98 }]);
    expect(run.ragDurationMs).toBe(11);
    expect(JSON.stringify(run)).not.toMatch(/embedding/i);
  });

  it('stores location mention offsets on the extraction snapshot', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.normalization.text = 'high winds toward port aldin';
    state.extraction.locationMentions = [
      {
        start: 18,
        end: 28,
        text: 'port aldin',
        normalizedPhrase: 'port aldin',
        resolvedHit: {
          region: { id: 'community-port-aldin', type: 'COMMUNITY' },
        } as never,
        candidates: [{ region: { id: 'community-port-aldin' } } as never],
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ];
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 4,
    });
    expect(run.extractionSnapshot).toEqual(
      expect.objectContaining({
        locationMentions: [
          expect.objectContaining({
            text: 'port aldin',
            start: 18,
            end: 28,
            regionId: 'community-port-aldin',
            regionIds: ['community-port-aldin'],
          }),
        ],
      }),
    );
  });

  it('stores LLM rejected claims instead of inferring them from resolvedClaims', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.claims.rejected = [
      {
        index: 0,
        claim: { regionId: 'outside' },
        rejectionReason: ClaimRejectionReason.OUTSIDE_ALLOWLIST,
        regionId: 'outside',
        locationSource: ClaimLocationSource.REPLY,
        contextRelation: ClaimContextRelation.REROUTE,
      },
    ];
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 8,
    });
    expect(run.rejectedClaims).toEqual(state.claims.rejected);
  });

  it('keeps the previous run as superseded and links the new current run', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    const first = await service.recordFromState(state, {
      status: UnderstandingRunStatus.MISSING_REPLY_CONTEXT,
      durationMs: 5,
    });
    state.claims.resolved = [persistableClaim()];
    const second = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 9,
    });
    expect(repo.rows).toHaveLength(2);
    expect(first.supersededAt).toBeInstanceOf(Date);
    expect(first.supersededByRunId).toBe(second.id);
    expect(second.previousRunId).toBe(first.id);
    expect(second.supersededAt).toBeNull();
    expect(repo.save).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: first.id,
        supersededByRunId: second.id,
      }),
    );
    expect(repo.save).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        id: second.id,
        previousRunId: first.id,
      }),
    );
    const current = await service.findCurrentRun(state.message.raw.id);
    expect(current?.id).toBe(second.id);
  });

  it('records a downstream failure on the existing run without replacing it', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.claims.resolved = [persistableClaim()];
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 6,
    });
    await service.recordDownstreamFailure(
      run.id,
      UnderstandingDownstreamStage.AGGREGATION,
      new Error('aggregation down'),
    );
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]?.id).toBe(run.id);
    expect(repo.rows[0]?.status).toBe(UnderstandingRunStatus.COMPLETED);
    expect(repo.rows[0]?.resolvedClaims).toEqual([persistableClaim()]);
    expect(repo.rows[0]?.downstreamStage).toBe(
      UnderstandingDownstreamStage.AGGREGATION,
    );
    expect(repo.rows[0]?.supersededAt).toBeNull();
  });

  it('snapshots the used replyContextChain and the direct parent id', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.reply.chain = [
      {
        rawMessageId: 'parent-b',
        externalMessageId: 'ctx-b',
        text: 'Changed course toward Bayside',
        publishedAt: new Date('2026-09-15T10:01:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [
          {
            start: 22,
            end: 29,
            text: 'bayside',
            normalizedPhrase: 'bayside',
            resolvedHit: null,
            candidates: [
              {
                region: { id: 'community-bayside' },
              } as never,
            ],
            role: LocationMentionRole.TARGET,
            roleSource: LocationMentionRoleSource.PATH,
          },
        ],
      },
      {
        rawMessageId: 'parent-a',
        externalMessageId: 'ctx-a',
        text: 'High winds toward Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 2,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    state.reply.truncated = true;
    state.reply.stopReason = 'MAX_CHARS';
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 11,
    });
    expect(run.replyRawMessageId).toBe('parent-b');
    expect(run.replyContextSnapshot).toEqual({
      truncated: true,
      stopReason: 'MAX_CHARS',
      missingAncestor: false,
      items: [
        {
          rawMessageId: 'parent-b',
          externalMessageId: 'ctx-b',
          depth: 1,
          text: 'Changed course toward Bayside',
          textHash: hashReplyContextText('Changed course toward Bayside'),
          locationCandidates: [
            {
              text: 'bayside',
              regionIds: ['community-bayside'],
              // The hand-built hit has no proven chain: no geo is persisted.
              regionGeo: {},
            },
          ],
        },
        {
          rawMessageId: 'parent-a',
          externalMessageId: 'ctx-a',
          depth: 2,
          text: 'High winds toward Port Aldin',
          textHash: hashReplyContextText('High winds toward Port Aldin'),
          locationCandidates: [],
        },
      ],
    });
  });

  it('snapshots missingAncestor when a later hop was missing', async () => {
    const repo = createRunRepo();
    const service = new MessageUnderstandingService(
      repo as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      createDataSource(repo) as never,
    );
    const state = new ProcessingState(rawMessage());
    state.reply.chain = [
      {
        rawMessageId: 'parent-b',
        externalMessageId: 'ctx-b',
        text: 'Changed course toward Bayside',
        publishedAt: new Date('2026-09-15T10:01:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    state.reply.stopReason = 'MISSING';
    state.reply.missingAncestor = true;
    const run = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 9,
    });
    expect(run.replyRawMessageId).toBe('parent-b');
    expect(run.replyContextSnapshot).toEqual({
      truncated: false,
      stopReason: 'MISSING',
      missingAncestor: true,
      items: [
        {
          rawMessageId: 'parent-b',
          externalMessageId: 'ctx-b',
          depth: 1,
          text: 'Changed course toward Bayside',
          textHash: hashReplyContextText('Changed course toward Bayside'),
          locationCandidates: [],
        },
      ],
    });
  });
});
