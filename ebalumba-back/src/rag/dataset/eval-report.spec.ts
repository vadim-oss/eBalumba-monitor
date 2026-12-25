import { mkdtemp, readFile, writeFile, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { evaluateGolden } from './eval-report';
import { renderEvalMarkdown } from './eval-report.markdown';
import { completeFixtureRows } from './fixtures/dataset-test-utils';
import { corruptedIntegrityRepresentation } from './fixtures/integrity-rows';
import { RagDatasetQuality, RagMismatchReason } from '../../common/enums';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_EVALUATOR_VERSION,
} from '../rag.constants';
import { isVerifiedImportRow } from './dataset-integrity-gate';
import {
  assertEmbeddingMetadata,
  currentEmbeddingMetadata,
  RagEmbeddingCompatibilityError,
} from './embedding-metadata';
import { communityPlaceholderMeta } from './fixtures/integrity-rows';
import { inStateGeo, regionGeoRecord } from './fixtures/placeholder-geo';

function vec(x: number, y: number): number[] {
  const values = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  values[0] = x;
  values[1] = y;
  return values;
}

describe('dataset eval and import helpers', () => {
  it('embeds the query text even when the golden row stores a passage embedding', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-q-'));
    try {
      const passage = vec(1, 0);
      const query = vec(0, 1);
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: '1',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingRevision: 'e5-passage-query-v1',
          corpusRevision: 7,
          reviewed: true,
          sourceDumpHash: 'eval-hash',
          embeddingDimensions: 384,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          gateConfig: {
            similarityThreshold: 0.5,
            minVerifiedNeighbors: 1,
            minSkeletonAgreement: 0,
            topK: 3,
          },
        }),
        'utf8',
      );
      await writeFile(
        join(dir, 'messages.jsonl'),
        `${JSON.stringify({
          id: 'g1',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-gold',
          reviewed: true,
          canonicalText: 'query text',
          contextRepresentation: '{"current":"query text","replies":[]}',
          embedding: passage,
          locationPlaceholders: {},
          resolvedClaims: [],
        })}\n${JSON.stringify({
          id: 'v1',
          quality: RagDatasetQuality.VERIFIED,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          split: 'VERIFIED_CORPUS',
          clusterId: 'c-corp',
          embedding: query,
          locationPlaceholders: {},
          resolvedClaims: [],
          sourceId: 'src',
        })}\n${JSON.stringify({
          id: 's1',
          quality: RagDatasetQuality.SILVER,
          split: 'VERIFIED_CORPUS',
          clusterId: 'c-silver',
          embedding: query,
          locationPlaceholders: {},
          resolvedClaims: [],
        })}\n`,
        'utf8',
      );
      const embedQuery = jest.fn(async () => query);
      await completeFixtureRows(dir);
      const report = await evaluateGolden(dir, { embedQuery });
      expect(embedQuery).toHaveBeenCalledWith(
        '{"current":"query text","replies":[]}',
      );
      expect(report.goldenCount).toBe(1);
      expect(report.verifiedCorpusCount).toBe(1);
      expect(report.corpusRevision).toBe(7);
      expect(report.mismatchReasons[RagMismatchReason.KIND]).toBeDefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not treat SILVER as retrieval corpus or unverified rows as golden', async () => {
    expect(() =>
      assertEmbeddingMetadata(
        {
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingDimensions: 384,
          embedding: new Array<number>(384).fill(0.01),
        },
        currentEmbeddingMetadata({
          embeddingProvider: 'local-transformers',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingDimensions: 384,
        }),
      ),
    ).toThrow(RagEmbeddingCompatibilityError);
    expect(() =>
      assertEmbeddingMetadata(
        {
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          embeddingRevision: RAG_EMBEDDING_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          embedding: new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0.01),
        },
        currentEmbeddingMetadata({
          embeddingProvider: 'local-transformers',
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
        }),
      ),
    ).not.toThrow();
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.SILVER,
          reviewed: false,
          split: 'VERIFIED_CORPUS',
        },
        true,
      ),
    ).toBe(false);
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.VERIFIED,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          reviewed: true,
          split: 'VERIFIED_CORPUS',
        },
        true,
      ),
    ).toBe(true);
    expect(
      isVerifiedImportRow(
        {
          quality: RagDatasetQuality.VERIFIED,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          reviewed: true,
          split: 'GOLDEN_HOLDOUT',
        },
        true,
      ),
    ).toBe(false);
  });

  it('does not count VERIFIED rows that remain in the golden split as corpus', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-golden-verified-'));
    try {
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          reviewed: true,
          datasetVersion: '1',
          sourceDumpHash: 'eval-hash',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingRevision: 'e5-passage-query-v1',
          embeddingDimensions: 384,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          gateConfig: {
            similarityThreshold: 0.5,
            minVerifiedNeighbors: 1,
            minSkeletonAgreement: 0,
            topK: 3,
          },
        }),
        'utf8',
      );
      const embedding = vec(1, 0);
      await writeFile(
        join(dir, 'messages.jsonl'),
        `${JSON.stringify({
          id: 'g1',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-gold',
          reviewed: true,
          canonicalText: 'query text',
          contextRepresentation: '{"current":"query text","replies":[]}',
          embedding,
          locationPlaceholders: {},
          resolvedClaims: [],
        })}\n${JSON.stringify({
          id: 'bad',
          quality: RagDatasetQuality.VERIFIED,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-bad',
          embedding,
          locationPlaceholders: {},
          resolvedClaims: [],
          sourceId: 'src',
        })}\n`,
        'utf8',
      );
      await completeFixtureRows(dir);
      const report = await evaluateGolden(dir, {
        embedQuery: async () => embedding,
      });
      expect(report.verifiedCorpusCount).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects an empty unreviewed dataset', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-empty-'));
    try {
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: '1',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingRevision: 'e5-passage-query-v1',
          reviewed: false,
          sourceDumpHash: 'empty',
          embeddingDimensions: 384,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
        }),
        'utf8',
      );
      await writeFile(join(dir, 'messages.jsonl'), '', 'utf8');
      await completeFixtureRows(dir);
      const report = await evaluateGolden(dir, {
        embedQuery: async () => [1],
      });
      expect(report.goldenCount).toBe(0);
      expect(report.verifiedCorpusCount).toBe(0);
      expect(report.acceptance.passed).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('evaluates REPLY and DEFAULT golden rows with shadow-style allowlists', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-prov-'));
    try {
      const replyVector = vec(1, 0);
      const defaultVector = vec(0, 1);
      const replyClaim = {
        index: 0,
        kind: 'THREAT',
        action: 'START',
        threatType: 'STORM_WIND',
        locationMention: {
          text: 'COMMUNITY_1_1',
          start: null,
          end: null,
          role: 'TARGET',
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: 'community-port-aldin',
          settlementId: null,
        },
        evidenceText: 'x',
        locationConfidence: 0.9,
        threatConfidence: 0.9,
        relationConfidence: 0.9,
        totalConfidence: 0.8,
        reasoningSummary: 't',
        movementDirection: null,
        locationSource: 'REPLY',
        contextRelation: 'CONTINUATION',
        contextRawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa00b1',
        replyDepth: 1,
        mentionedModels: [],
      };
      const defaultClaim = {
        ...replyClaim,
        locationSource: 'DEFAULT',
        contextRelation: 'NONE',
        contextRawMessageId: null,
        replyDepth: null,
      };
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: '1',
          sourceDumpHash: 'prov',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingRevision: 'e5-passage-query-v1',
          embeddingDimensions: 384,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          reviewed: true,
          gateConfig: {
            similarityThreshold: 0.1,
            minVerifiedNeighbors: 1,
            minSkeletonAgreement: 0,
            topK: 3,
          },
        }),
        'utf8',
      );
      const replyPlaceholders = {
        COMMUNITY_1_1: {
          regionId: 'community-port-aldin',
          provenance: 'REPLY',
          replyRawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa00b1',
          replyDepth: 1,
          ...communityPlaceholderMeta(),
        },
      };
      const replySkeleton = [
        {
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM_WIND',
          role: 'TARGET',
          scopeType: 'COMMUNITY',
          movementDirection: null,
          infoHorizon: null,
          locationSource: 'REPLY',
          contextRelation: 'CONTINUATION',
          locationPlaceholder: 'COMMUNITY_1_1',
        },
      ];
      await writeFile(
        join(dir, 'messages.jsonl'),
        [
          {
            id: 'g-reply',
            quality: RagDatasetQuality.GOLDEN_HOLDOUT,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            embeddingRevision: RAG_EMBEDDING_VERSION,
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            sourceNamespace: null,
            sourceEmojiTokens: [],
            sourceEmojiSignature: 'CURRENT',
            split: 'GOLDEN_HOLDOUT',
            clusterId: 'gold-reply',
            reviewed: true,
            contextRepresentation: '{"current":"reply query","replies":[]}',
            embedding: replyVector,
            locationPlaceholders: replyPlaceholders,
            claimSkeleton: replySkeleton,
            resolvedClaims: [replyClaim],
          },
          {
            id: 'v-reply',
            quality: RagDatasetQuality.VERIFIED,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            embeddingRevision: RAG_EMBEDDING_VERSION,
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            sourceNamespace: null,
            sourceEmojiTokens: [],
            sourceEmojiSignature: 'CURRENT',
            contextRepresentation: '{"current":"","replies":[]}',
            split: 'VERIFIED_CORPUS',
            clusterId: 'corp-reply',
            embedding: replyVector,
            locationPlaceholders: replyPlaceholders,
            claimSkeleton: replySkeleton,
            resolvedClaims: [replyClaim],
            sourceId: 'src',
          },
          {
            id: 'g-default',
            quality: RagDatasetQuality.GOLDEN_HOLDOUT,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            embeddingRevision: RAG_EMBEDDING_VERSION,
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            sourceNamespace: null,
            sourceEmojiTokens: [],
            sourceEmojiSignature: 'CURRENT',
            split: 'GOLDEN_HOLDOUT',
            clusterId: 'gold-default',
            reviewed: true,
            contextRepresentation: '{"current":"default query","replies":[]}',
            embedding: defaultVector,
            defaultRegionId: 'community-port-aldin',
            locationPlaceholders: {},
            claimSkeleton: [
              {
                ...replySkeleton[0],
                locationSource: 'DEFAULT',
                locationPlaceholder: null,
                contextRelation: 'NONE',
              },
            ],
            resolvedClaims: [defaultClaim],
          },
          {
            id: 'v-default',
            quality: RagDatasetQuality.VERIFIED,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            embeddingRevision: RAG_EMBEDDING_VERSION,
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            sourceNamespace: null,
            sourceEmojiTokens: [],
            sourceEmojiSignature: 'CURRENT',
            contextRepresentation: '{"current":"","replies":[]}',
            split: 'VERIFIED_CORPUS',
            clusterId: 'corp-default',
            embedding: defaultVector,
            defaultRegionId: 'community-port-aldin',
            locationPlaceholders: {},
            claimSkeleton: [
              {
                ...replySkeleton[0],
                locationSource: 'DEFAULT',
                locationPlaceholder: null,
                contextRelation: 'NONE',
              },
            ],
            resolvedClaims: [defaultClaim],
            sourceId: 'src',
          },
        ]
          .map((row) => JSON.stringify(row))
          .join('\n'),
        'utf8',
      );
      await completeFixtureRows(dir);
      const report = await evaluateGolden(dir, {
        embedQuery: async (text) =>
          text.includes('reply') ? replyVector : defaultVector,
      });
      expect(report.goldenCount).toBe(2);
      expect(report.sliceGroups.locationSource.REPLY.total).toBe(1);
      expect(report.sliceGroups.locationSource.DEFAULT.total).toBe(1);
      expect(report.messageLevelExactMatch).toBe(2);
      expect(report.acceptance.passed).toBe(true);
      expect(report.acceptance.nonZeroCoverage).toBe(true);
      expect(report.acceptedCount).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails acceptance when the gate rejects every golden row', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-zero-'));
    try {
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: '1',
          sourceDumpHash: 'zero',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingRevision: 'e5-passage-query-v1',
          embeddingDimensions: 384,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          reviewed: true,
          gateConfig: {
            similarityThreshold: 0.99,
            minVerifiedNeighbors: 9,
            minSkeletonAgreement: 1,
            topK: 3,
          },
        }),
        'utf8',
      );
      await writeFile(
        join(dir, 'messages.jsonl'),
        `${JSON.stringify({
          id: 'g1',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-gold',
          reviewed: true,
          contextRepresentation: '{"current":"query","replies":[]}',
          embedding: vec(1, 0),
          locationPlaceholders: {},
          resolvedClaims: [],
        })}\n${JSON.stringify({
          id: 'v1',
          quality: RagDatasetQuality.VERIFIED,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          contextRepresentation: '{"current":"","replies":[]}',
          split: 'VERIFIED_CORPUS',
          clusterId: 'c-corp',
          embedding: vec(0, 1),
          locationPlaceholders: {},
          resolvedClaims: [],
        })}\n`,
        'utf8',
      );
      await completeFixtureRows(dir);
      const report = await evaluateGolden(dir, {
        embedQuery: async () => vec(1, 0),
      });
      expect(report.acceptedCount).toBe(0);
      expect(report.autoResolvePrecision).toBeNull();
      expect(report.acceptance.nonZeroCoverage).toBe(false);
      expect(report.acceptance.passed).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports nickname holdout family slices without leaking into the corpus', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-nickname-'));
    try {
      const family = [
        {
          id: 'nickname-positive',
          family: 'nickname-holdout',
          familyRole: 'positive',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          reviewed: true,
          text: 'Lakeshire take shelter, the storm system known as the Beast is heading toward the city along Harbour Road, Willowbank',
          canonicalText: 'lakeshire positive',
          contextRepresentation:
            '{"current":"lakeshire positive","replies":[]}',
          embedding: vec(1, 0),
          expectedUnknownMentions: [{ text: 'Beast' }],
          locationPlaceholders: {},
          resolvedClaims: [],
        },
        {
          id: 'nickname-weather',
          family: 'nickname-holdout',
          familyRole: 'weather',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          reviewed: true,
          text: 'Southport, a beast of a thunderstorm outside right now',
          canonicalText: 'southport weather',
          contextRepresentation: '{"current":"southport weather","replies":[]}',
          embedding: vec(0, 1),
          expectedUnknownMentions: [{ text: 'beast' }],
          locationPlaceholders: {},
          resolvedClaims: [],
        },
        {
          id: 'nickname-advertisement',
          family: 'nickname-holdout',
          familyRole: 'advertisement',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          reviewed: true,
          text: 'Beast Outdoor store has discounts today',
          canonicalText: 'shop ad',
          contextRepresentation: '{"current":"shop ad","replies":[]}',
          embedding: vec(0, 1),
          expectedUnknownMentions: [{ text: 'Beast' }],
          locationPlaceholders: {},
          resolvedClaims: [],
        },
        {
          id: 'nickname-weather-infra',
          family: 'nickname-holdout',
          familyRole: 'weather_infra',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
          sourceNamespace: null,
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT',
          split: 'GOLDEN_HOLDOUT',
          reviewed: true,
          text: 'Power cuts are possible because that beast of a storm hit the lines',
          canonicalText: 'power cuts weather',
          contextRepresentation:
            '{"current":"power cuts weather","replies":[]}',
          embedding: vec(0, 1),
          expectedUnknownMentions: [{ text: 'beast' }],
          locationPlaceholders: {},
          resolvedClaims: [],
        },
      ];
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          datasetVersion: '6',
          sourceDumpHash: 'nickname',
          embeddingModel: 'Xenova/multilingual-e5-small',
          embeddingRevision: 'e5-passage-query-v1',
          embeddingDimensions: 384,
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          reviewed: true,
          gateConfig: {
            similarityThreshold: 0.99,
            minVerifiedNeighbors: 3,
            minSkeletonAgreement: 1,
            topK: 3,
          },
        }),
        'utf8',
      );
      await writeFile(
        join(dir, 'messages.jsonl'),
        `${family.map((row) => JSON.stringify(row)).join('\n')}\n${JSON.stringify(
          {
            id: 'v1',
            quality: RagDatasetQuality.VERIFIED,
            contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
            canonicalizerVersion: RAG_CANONICALIZER_VERSION,
            embeddingRevision: RAG_EMBEDDING_VERSION,
            embeddingModel: DEFAULT_EMBEDDING_MODEL,
            embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
            sourceNamespace: null,
            sourceEmojiTokens: [],
            sourceEmojiSignature: 'CURRENT',
            contextRepresentation: '{"current":"","replies":[]}',
            split: 'VERIFIED_CORPUS',
            clusterId: 'c-corp',
            embedding: vec(0, 1),
            canonicalText: 'storm to southport',
            locationPlaceholders: {},
            resolvedClaims: [],
            sourceId: 'src',
          },
        )}\n`,
        'utf8',
      );
      await completeFixtureRows(dir);
      const report = await evaluateGolden(dir, {
        embedQuery: async (text: string) =>
          text.includes('positive') ? vec(1, 0) : vec(0, 1),
      });
      expect(report.verifiedCorpusCount).toBe(1);
      expect(report.familySlices).toEqual({
        positiveRecall: { total: 1, exact: 0, llmFallback: 1 },
        weatherFalsePositive: { total: 1, count: 0 },
        advertisementFalsePositive: { total: 1, count: 0 },
        weatherInfraFalsePositive: { total: 1, count: 0 },
        unknownTermAccuracy: { total: 4, exact: 4 },
      });
      const markdown = renderEvalMarkdown(report, {
        corpus: 'spec dataset',
        retrieval: 'vector',
        command: 'spec',
      });
      expect(markdown).toContain('| weather_infra | false positives | 0/1 |');
      expect(markdown).toContain(
        '| all four | unknown-term spans exact | 4/4 |',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('eval report through the shared resolution core', () => {
  function embedded(row: Record<string, unknown>): Record<string, unknown> {
    return {
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      embeddingRevision: RAG_EMBEDDING_VERSION,
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
      sourceNamespace: null,
      sourceEmojiTokens: [],
      sourceEmojiSignature: 'CURRENT',
      locationPlaceholders: {},
      locationMentions: [
        {
          start: 0,
          end: 8,
          text: 'riverton',
          resolvedRegionId: 'r-riverton',
          candidates: [{ regionId: 'r-riverton', regionType: 'COMMUNITY' }],
          regionGeo: regionGeoRecord(
            'r-riverton',
            inStateGeo('r-riverton-state'),
          ),
        },
      ],
      reviewed: true,
      ...row,
    };
  }

  function negative(id: string, sourceId: string): Record<string, unknown> {
    return embedded({
      id,
      sourceId,
      externalMessageId: id,
      quality: RagDatasetQuality.VERIFIED,
      split: 'VERIFIED_CORPUS',
      clusterId: `c-${id}`,
      contextRepresentation: `{"current":"${id}","replies":[]}`,
      embedding: vec(1, 0),
      resolvedClaims: [],
      messageDecision: 'NON_ACTIONABLE',
      messageClass: 'SERVICE',
    });
  }

  function farThreatClaim(): Record<string, unknown> {
    return {
      index: 0,
      kind: 'THREAT',
      action: 'START',
      threatType: 'STORM_TORNADO',
      locationMention: { text: 'riverton', start: 0, end: 8, role: 'TARGET' },
      location: {
        countryId: null,
        stateId: 'r-riverton-state',
        communityId: 'r-riverton',
        settlementId: null,
      },
      evidenceText: 'riverton tornado',
      locationConfidence: 0.9,
      threatConfidence: 0.9,
      relationConfidence: 0.9,
      totalConfidence: 0.8,
      reasoningSummary: 'tornado reported over riverton',
      movementDirection: null,
      locationSource: 'CURRENT',
      contextRelation: 'NONE',
      contextRawMessageId: null,
      replyDepth: null,
      mentionedModels: [],
    };
  }

  async function writeManifest(dir: string, extra: Record<string, unknown>) {
    await writeFile(
      join(dir, 'manifest.json'),
      JSON.stringify({
        datasetVersion: '1',
        sourceDumpHash: 'eval-core',
        reviewed: true,
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
        embeddingRevision: RAG_EMBEDDING_VERSION,
        embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
        contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
        canonicalizerVersion: RAG_CANONICALIZER_VERSION,
        ...extra,
      }),
      'utf8',
    );
  }

  it('accepts a VERIFIED negative, explains rejections and writes bounded details', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-core-'));
    try {
      await writeManifest(dir, {
        gateConfig: {
          similarityThreshold: 0.95,
          minVerifiedNeighbors: 3,
          minSkeletonAgreement: 1,
          topK: 5,
          ignoreSimilarityThreshold: 0.98,
          ignoreMinVerifiedNeighbors: 3,
          ignoreMinClassAgreement: 1,
        },
      });
      const rows = [
        embedded({
          id: 'g-neg',
          text: 'riverton subscribe',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-g-neg',
          contextRepresentation: '{"current":"g-neg","replies":[]}',
          embedding: vec(1, 0),
          resolvedClaims: [],
          messageDecision: 'NON_ACTIONABLE',
          messageClass: 'SERVICE',
        }),
        embedded({
          id: 'g-far',
          text: 'riverton tornado',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-g-far',
          contextRepresentation: '{"current":"g-far","replies":[]}',
          embedding: vec(0, 1),
          resolvedClaims: [farThreatClaim()],
          messageDecision: 'ACTIONABLE',
          messageClass: 'THREAT',
        }),
        negative('n1', 'src-1'),
        negative('n2', 'src-2'),
        negative('n3', 'src-3'),
      ];
      await writeFile(
        join(dir, 'messages.jsonl'),
        rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
        'utf8',
      );
      await completeFixtureRows(dir);
      const queries: Record<string, number[]> = {
        '{"current":"g-neg","replies":[]}': vec(1, 0),
        '{"current":"g-far","replies":[]}': vec(0.6, 0.8),
      };
      const report = await evaluateGolden(dir, {
        embedQuery: async (text) => queries[text] ?? vec(0, 0),
      });
      expect(report.nonActionableAcceptedCount).toBe(1);
      expect(report.actionableAcceptedCount).toBe(0);
      expect(report.acceptedCount).toBe(1);
      expect(report.rejectedCount).toBe(1);
      expect(report.nonActionable).toMatchObject({
        correct: 1,
        missedActionableCount: 0,
      });
      expect(report.autoResolvePrecision).toBe(1);
      expect(report.gateRejectionReasons).toMatchObject({
        ACTIONABLE_TARGET_MISSING: 1,
        INSUFFICIENT_VERIFIED_NEIGHBORS: 1,
      });
      expect(report.similarity.top1).toMatchObject({
        count: 2,
        atOrAboveActionableThreshold: 1,
        atOrAboveIgnoreThreshold: 1,
        max: 1,
      });
      // Claim mismatches are counted only for accepted actionable candidates.
      expect(
        Object.values(report.mismatchReasons).every((count) => count === 0),
      ).toBe(true);
      expect(report.acceptance.passed).toBe(true);
      const details = (await readFile(join(dir, report.detailsFile), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(details).toHaveLength(2);
      expect(details.find((item) => item.id === 'g-neg')).toMatchObject({
        decision: 'ACCEPTED_NON_ACTIONABLE',
        messageClass: 'SERVICE',
        referenceDecision: 'NON_ACTIONABLE',
        correct: true,
      });
      const far = details.find((item) => item.id === 'g-far');
      expect(far).toMatchObject({ decision: 'REJECTED', correct: false });
      expect((far?.topScores as number[]).length).toBeLessThanOrEqual(5);
      expect(JSON.stringify(details)).not.toContain('tornado');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('filters a corrupted corpus neighbour before consensus and reports it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-integrity-'));
    try {
      await writeManifest(dir, {
        gateConfig: {
          similarityThreshold: 0.95,
          minVerifiedNeighbors: 3,
          minSkeletonAgreement: 1,
          topK: 5,
          ignoreSimilarityThreshold: 0.98,
          ignoreMinVerifiedNeighbors: 3,
          ignoreMinClassAgreement: 1,
        },
      });
      const rows = [
        embedded({
          id: 'g-neg',
          text: 'riverton subscribe',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-g-neg',
          contextRepresentation: '{"current":"g-neg","replies":[]}',
          embedding: vec(1, 0),
          resolvedClaims: [],
          messageDecision: 'NON_ACTIONABLE',
          messageClass: 'SERVICE',
        }),
        negative('n1', 'src-1'),
        negative('n2', 'src-2'),
        negative('n3', 'src-3'),
        // Same similarity as the negatives; unfiltered it would veto them as
        // CONFLICTING_ACTIONABLE.
        embedded({
          id: 'x-corrupted',
          sourceId: 'src-4',
          externalMessageId: 'x-corrupted',
          quality: RagDatasetQuality.VERIFIED,
          split: 'VERIFIED_CORPUS',
          clusterId: 'c-x-corrupted',
          contextRepresentation: '{"current":"x-corrupted","replies":[]}',
          embedding: vec(1, 0),
          ...corruptedIntegrityRepresentation(),
          messageDecision: 'ACTIONABLE',
          messageClass: 'THREAT',
        }),
      ];
      await writeFile(
        join(dir, 'messages.jsonl'),
        rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
        'utf8',
      );
      await completeFixtureRows(dir);

      const report = await evaluateGolden(dir, {
        embedQuery: async () => vec(1, 0),
      });

      expect(report.evaluatorVersion).toBe(RAG_EVALUATOR_VERSION);
      expect(report.nonActionableAcceptedCount).toBe(1);
      expect(report.integrity).toEqual({
        candidateLimit: 20,
        neighboursChecked: 4,
        neighboursFiltered: 1,
        reasonCounts: { TARGET_PLACEHOLDER_MISSING: 1 },
        queriesWithFilteredNeighbours: 1,
        windowExhaustedCount: 0,
      });
      const details = (await readFile(join(dir, report.detailsFile), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(details[0]).toMatchObject({
        decision: 'ACCEPTED_NON_ACTIONABLE',
        integrity: { filtered: 1, windowExhausted: false },
      });
      expect(JSON.stringify(details)).not.toContain('x-corrupted');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps raw topScores and reports the scores the consensus actually used', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-resolution-scores-'));
    // Unit vectors whose dot product with vec(1, 0) is the wanted score:
    // rank k scores 1 - 0.002k, all above the ignore threshold.
    const score = (rank: number) =>
      Math.round((1 - 0.002 * rank) * 10000) / 10000;
    const unitAt = (rank: number) =>
      vec(score(rank), Math.sqrt(1 - score(rank) ** 2));
    const corruptedAt = (rank: number) =>
      embedded({
        id: `x-${rank}`,
        sourceId: `src-x-${rank}`,
        externalMessageId: `x-${rank}`,
        quality: RagDatasetQuality.VERIFIED,
        split: 'VERIFIED_CORPUS',
        clusterId: `c-x-${rank}`,
        contextRepresentation: `{"current":"x-${rank}","replies":[]}`,
        embedding: unitAt(rank),
        ...corruptedIntegrityRepresentation(),
        messageDecision: 'ACTIONABLE',
        messageClass: 'THREAT',
      });
    const negativeAt = (rank: number, id: string) => ({
      ...negative(id, `src-${id}`),
      embedding: unitAt(rank),
    });
    try {
      await writeManifest(dir, {
        gateConfig: {
          similarityThreshold: 0.95,
          minVerifiedNeighbors: 3,
          minSkeletonAgreement: 1,
          topK: 5,
          ignoreSimilarityThreshold: 0.98,
          ignoreMinVerifiedNeighbors: 3,
          ignoreMinClassAgreement: 1,
        },
      });
      const rows = [
        embedded({
          id: 'g-neg',
          text: 'riverton subscribe',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-g-neg',
          contextRepresentation: '{"current":"g-neg","replies":[]}',
          embedding: vec(1, 0),
          resolvedClaims: [],
          messageDecision: 'NON_ACTIONABLE',
          messageClass: 'SERVICE',
        }),
        corruptedAt(1),
        negativeAt(2, 'n1'),
        corruptedAt(3),
        negativeAt(4, 'n2'),
        corruptedAt(5),
        negativeAt(6, 'n3'),
      ];
      await writeFile(
        join(dir, 'messages.jsonl'),
        rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
        'utf8',
      );
      await completeFixtureRows(dir);

      const report = await evaluateGolden(dir, {
        embedQuery: async () => vec(1, 0),
      });
      const [detail] = (await readFile(join(dir, report.detailsFile), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);

      expect(report.nonActionableAcceptedCount).toBe(1);
      // Raw retrieval, unchanged meaning: ranks 1..5 including invalid ones.
      expect(detail?.topScores).toEqual([1, 2, 3, 4, 5].map(score));
      // What the consensus used: the valid ranks 2, 4 and 6.
      expect(detail?.resolutionTopScores).toEqual([2, 4, 6].map(score));
      expect(detail?.integrity).toEqual({
        filtered: 3,
        windowExhausted: false,
      });
      expect(report.similarity.top1.max).toBe(score(1));
      expect(report.resolutionSimilarity.top1.max).toBe(score(2));
      expect(report.resolutionSimilarity.top3.max).toBe(score(6));
      expect(report.resolutionSimilarity.top5.count).toBe(0);
      expect(JSON.stringify(detail)).not.toMatch(/x-\d|"n\d"/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses reviewed rows without a valid message-level label', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rag-eval-label-'));
    try {
      await writeManifest(dir, {});
      const rows = [
        embedded({
          id: 'g-unresolved',
          quality: RagDatasetQuality.GOLDEN_HOLDOUT,
          split: 'GOLDEN_HOLDOUT',
          clusterId: 'c-g',
          contextRepresentation: '{"current":"g","replies":[]}',
          embedding: vec(1, 0),
          resolvedClaims: [],
          messageDecision: 'UNRESOLVED',
          messageClass: 'UNCERTAIN',
        }),
        negative('n1', 'src-1'),
      ];
      await writeFile(
        join(dir, 'messages.jsonl'),
        rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
        'utf8',
      );
      await completeFixtureRows(dir);
      await expect(
        evaluateGolden(dir, { embedQuery: async () => vec(1, 0) }),
      ).rejects.toThrow(/eval refused.*UNRESOLVED_NOT_REVIEWABLE/s);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
