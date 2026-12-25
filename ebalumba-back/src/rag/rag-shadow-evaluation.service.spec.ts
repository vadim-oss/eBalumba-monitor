import { Logger } from '@nestjs/common';
import {
  RagShadowEvaluationService,
  ShadowRetrievalUnavailableError,
} from './rag-shadow-evaluation.service';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  RagShadowGateDecision,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import type { AppConfig } from '../common/config/app-config.service';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from './rag.constants';
import { RagLocalResolutionService } from './rag-local-resolution.service';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import { currentHitVersions } from './dataset/fixtures/integrity-rows';
import { emptyNeighbourIntegrity } from './neighbour-integrity-filter';

const DEFAULT_REGION = 'community-port-aldin';

describe('RagShadowEvaluationService DEFAULT provenance', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passes defaultRegionId from current snapshot into the allowlist', async () => {
    const searchVerifiedExperience = jest.fn(async () => [
      {
        experienceId: 'n1',
        score: 0.99,
        claimSkeleton: [
          {
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            role: LocationMentionRole.TARGET,
            scopeType: ThreatScope.COMMUNITY,
            movementDirection: null,
            infoHorizon: null,
            locationSource: ClaimLocationSource.DEFAULT,
            contextRelation: ClaimContextRelation.NONE,
            locationPlaceholder: null,
          },
        ],
        locationPlaceholders: {},
        resolvedClaims: [
          {
            index: 0,
            kind: SignalKind.THREAT,
            action: ThreatAction.START,
            threatType: ThreatType.STORM_WIND,
            locationMention: {
              text: null,
              start: null,
              end: null,
              role: LocationMentionRole.TARGET,
            },
            location: {
              countryId: null,
              stateId: null,
              communityId: DEFAULT_REGION,
              settlementId: null,
            },
            evidenceText: 'x',
            locationConfidence: 0.4,
            threatConfidence: 0.7,
            relationConfidence: 0.9,
            totalConfidence: 0.5,
            reasoningSummary: 't',
            movementDirection: null,
            locationSource: ClaimLocationSource.DEFAULT,
            contextRelation: ClaimContextRelation.NONE,
            mentionedModels: [],
          },
        ],
        processingPath: 'DETERMINISTIC',
        versions: currentHitVersions(),
        provenance: {
          messageUnderstandingRunId: 'n-run',
          rawMessageId: 'n-raw',
          sourceId: 'src',
          qualityStatus: 'VERIFIED',
        },
      },
    ]);
    const save = jest.fn(
      async (row: { gateDecision: RagShadowGateDecision }) => ({
        id: 'eval-1',
        ...row,
      }),
    );
    const embeddings = {
      name: 'local-transformers',
      embedQuery: async () => [1, 0],
      embedDocument: async () => [1, 0],
      embedDocumentBatch: async () => [],
    } as EmbeddingProvider;
    const appConfig = {
      rag: {
        shadowRetrievalEnabled: () => true,
        vectorAutoResolveThreshold: () => 0.5,
        vectorAutoIgnoreThreshold: () => 0.98,
        minVerifiedNeighbors: () => 1,
        autoIgnoreMinVerifiedNeighbors: () => 3,
        minSkeletonAgreement: () => 0,
        autoIgnoreMinClassAgreement: () => 1,
        topK: () => 3,
        retrievalMode: () => 'vector' as const,
      },
      ai: {
        embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
        embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
      },
    } as AppConfig;
    const local = new RagLocalResolutionService(
      { searchVerifiedExperience } as never,
      new RagTextCanonicalizer(),
      { currentRevision: async () => 1 } as never,
      embeddings,
      appConfig,
    );
    const service = new RagShadowEvaluationService(
      {
        findOne: async () => ({
          id: 'run-1',
          resolvedClaims: [],
          extractionSnapshot: {
            locationMentions: [{ regionId: DEFAULT_REGION }],
          },
          replyContextSnapshot: null,
          currentMessageSnapshot: {
            normalizedText: 'alert',
            defaultRegionId: DEFAULT_REGION,
          },
        }),
      } as never,
      {
        findOne: async () => null,
        create: (value: unknown) => value,
        save,
      } as never,
      {
        findByUnderstandingRunId: async () => ({
          id: 'exp-1',
          locationPlaceholders: {},
          contextRepresentation: 'alert',
        }),
      } as never,
      { record: jest.fn() } as never,
      local,
      embeddings,
      appConfig,
    );
    const result = await service.evaluateForRun({
      understandingRunId: 'run-1',
      experienceId: 'exp-1',
      canonicalText: 'alert',
      queryContextRepresentation: 'alert',
    });
    expect(result?.gateDecision).toBe(
      RagShadowGateDecision.ACCEPTED_ACTIONABLE,
    );
    expect(save.mock.calls[0]?.[0].gateDecision).toBe(
      RagShadowGateDecision.ACCEPTED_ACTIONABLE,
    );
    expect(save.mock.calls[0]?.[0]).toMatchObject({ retrievalMode: 'vector' });
  });

  it('records the retrieval mode that produced the neighbours', async () => {
    const save = jest.fn(async (row: object) => ({ id: 'eval-2', ...row }));
    const resolve = jest.fn(async () => ({
      decision: RagShadowGateDecision.REJECTED,
      claims: [],
      reasons: ['INSUFFICIENT_VERIFIED_NEIGHBORS'],
      neighbors: [{ experienceId: 'n1', score: 0.91, claimSkeleton: [] }],
      skeletonConsensus: [],
      conflictingSkeletonMargin: null,
      corpusRevision: 3,
      evaluatorVersion: 'v',
      gateConfigHash: 'hash',
      durationMs: 1,
      contextRepresentation: 'alert',
      messageClass: null,
      messageDecision: null,
      integrity: emptyNeighbourIntegrity(),
      retrievalMode: 'hybrid' as const,
    }));
    const service = new RagShadowEvaluationService(
      { findOne: async () => null } as never,
      {
        findOne: async () => null,
        create: (value: unknown) => value,
        save,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { record: jest.fn() } as never,
      {
        resolve,
        queryFromSnapshots: () => ({ locationPlaceholders: {} }),
      } as never,
      { name: 'local-transformers' } as never,
      {
        rag: { shadowRetrievalEnabled: () => true },
        ai: {
          embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
        },
      } as never,
    );

    await service.evaluateForRun({
      understandingRunId: 'run-2',
      canonicalText: 'alert',
    });

    expect(save.mock.calls[0]?.[0]).toMatchObject({
      retrievalMode: 'hybrid',
      neighbors: [{ experienceId: 'n1', score: 0.91, claimSkeleton: [] }],
    });
  });

  it('stores nothing, counts the attempt unavailable and throws, so the worker retries', async () => {
    const save = jest.fn();
    const resolve = jest.fn(async () => ({
      decision: RagShadowGateDecision.UNAVAILABLE,
      claims: [],
      reasons: ['EMBEDDING_UNAVAILABLE'],
      neighbors: [],
      skeletonConsensus: [],
      conflictingSkeletonMargin: null,
      corpusRevision: 3,
      evaluatorVersion: 'v',
      gateConfigHash: 'hash',
      durationMs: 1,
      contextRepresentation: 'alert',
      messageClass: null,
      messageDecision: null,
      integrity: emptyNeighbourIntegrity(),
      retrievalMode: 'vector' as const,
    }));
    const record = jest.fn();
    const recordUnavailable = jest.fn();
    const service = new RagShadowEvaluationService(
      { findOne: async () => null } as never,
      {
        findOne: async () => null,
        create: (value: unknown) => value,
        save,
      } as never,
      { findByUnderstandingRunId: async () => null } as never,
      { record, recordUnavailable } as never,
      {
        resolve,
        queryFromSnapshots: () => ({ locationPlaceholders: {} }),
      } as never,
      { name: 'local-transformers' } as never,
      { rag: { shadowRetrievalEnabled: () => true } } as never,
    );

    await expect(
      service.evaluateForRun({
        understandingRunId: 'run-3',
        canonicalText: 'alert',
      }),
    ).rejects.toBeInstanceOf(ShadowRetrievalUnavailableError);
    expect(save).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(recordUnavailable).toHaveBeenCalledTimes(1);
  });

  it('evaluates a message once: an older-revision row is returned, nothing re-runs', async () => {
    const stored = { id: 'eval-old', corpusRevision: 1 };
    const findOne = jest.fn(async () => stored);
    const save = jest.fn();
    const resolve = jest.fn();
    const service = new RagShadowEvaluationService(
      { findOne: jest.fn() } as never,
      { findOne, save } as never,
      { findByUnderstandingRunId: jest.fn() } as never,
      { record: jest.fn() } as never,
      { resolve, queryFromSnapshots: jest.fn() } as never,
      { name: 'local-transformers' } as never,
      { rag: { shadowRetrievalEnabled: () => true } } as never,
    );
    const result = await service.evaluateForRun({
      understandingRunId: 'run-1',
      canonicalText: 'alert',
    });
    expect(result).toBe(stored);
    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { messageUnderstandingRunId: 'run-1' },
      }),
    );
    expect(resolve).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
