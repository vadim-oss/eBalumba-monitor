import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import { EmbeddingUnavailableError } from '../ai/embeddings/embedding-vector';
import { RagShadowGateDecision } from '../common/enums';
import type { AppConfig } from '../common/config/app-config.service';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import { contextEnvelope } from './context-envelope';
import {
  fuseHybridRows,
  type HybridHitRow,
} from './rag-experience.query.repository';
import {
  lexicalQueryText,
  RagLocalResolutionService,
  type LocalResolutionQuery,
} from './rag-local-resolution.service';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  type RagRetrievalMode,
} from './rag.constants';
import { currentHitVersions } from './dataset/fixtures/integrity-rows';

const CURRENT = 'tornado spotted near COMMUNITY_1_1';
const REPRESENTATION = contextEnvelope({
  current: CURRENT,
  replies: [{ depth: 1, text: 'storm over COMMUNITY_1_2' }],
}).representation;

function appConfig(mode: RagRetrievalMode): AppConfig {
  return {
    rag: {
      vectorAutoResolveThreshold: () => 0.95,
      vectorAutoIgnoreThreshold: () => 0.98,
      minVerifiedNeighbors: () => 3,
      autoIgnoreMinVerifiedNeighbors: () => 3,
      minSkeletonAgreement: () => 1,
      autoIgnoreMinClassAgreement: () => 1,
      topK: () => 5,
      retrievalMode: () => mode,
    },
    ai: {
      embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
    },
  } as AppConfig;
}

function query(): LocalResolutionQuery {
  return {
    contextRepresentation: REPRESENTATION,
    locationPlaceholders: {},
    allowlist: {
      currentRegionIds: new Set(),
      replyItems: [],
      defaultRegionId: null,
    },
    unresolvedMentionCount: 0,
    locationMentionCount: 0,
    currentMessageText: 'tornado spotted near Riverton',
    currentRawMessageId: 'raw-1',
    deterministicHints: [],
    mentionedModels: [],
    sourceWeight: 0.5,
    excludeExperienceId: 'exp-self',
  };
}

function row(
  id: string,
  ranks: { vector: number | null; lexical: number | null },
  score: number,
): HybridHitRow {
  return {
    experienceId: id,
    score,
    vectorRank: ranks.vector,
    lexicalRank: ranks.lexical,
    lexicalSimilarity: ranks.lexical == null ? null : 0.5,
    claimSkeleton: [],
    locationPlaceholders: {},
    resolvedClaims: [],
    processingPath: 'DETERMINISTIC',
    messageUnderstandingRunId: `${id}-run`,
    rawMessageId: `${id}-raw`,
    storageSourceId: 'src',
    originalSourceId: null,
    originalExternalMessageId: null,
    qualityStatus: 'VERIFIED',
    messageDecision: null,
    messageClass: null,
    sourceNamespace: null,
    sourceEmojiTokens: null,
    sourceEmojiSignature: null,
    ...currentHitVersions(),
  };
}

describe('Local RAG retrieval modes', () => {
  const embedQuery = jest.fn(async () => [1, 0]);
  const embeddings = {
    name: 'local-transformers',
    embedQuery,
    embedDocument: async () => [1, 0],
    embedDocumentBatch: async () => [],
  } as EmbeddingProvider;

  function service(mode: RagRetrievalMode) {
    const experiences = {
      searchVerifiedExperience: jest.fn(async () => []),
      searchHybrid: jest.fn(async () => []),
    };
    const local = new RagLocalResolutionService(
      experiences as never,
      new RagTextCanonicalizer(),
      { currentRevision: async () => 4 } as never,
      embeddings,
      appConfig(mode),
    );
    return { local, experiences };
  }

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retrieves by vector under the default configuration and says so', async () => {
    const { local, experiences } = service('vector');

    const result = await local.resolve(query());

    expect(experiences.searchVerifiedExperience).toHaveBeenCalledTimes(1);
    expect(experiences.searchHybrid).not.toHaveBeenCalled();
    expect(result.retrievalMode).toBe('vector');
  });

  it('sends hybrid retrieval the embedding and the current canonical text', async () => {
    const { local, experiences } = service('hybrid');

    const result = await local.resolve(query());

    expect(embedQuery).toHaveBeenCalledWith(REPRESENTATION);
    expect(experiences.searchVerifiedExperience).not.toHaveBeenCalled();
    expect(experiences.searchHybrid).toHaveBeenCalledWith(
      expect.objectContaining({
        embedding: [1, 0],
        queryText: CURRENT,
        excludeExperienceId: 'exp-self',
        topK: 20,
      }),
    );
    expect(result.retrievalMode).toBe('hybrid');
  });

  it('lets an explicit mode override the configuration', async () => {
    const { local, experiences } = service('vector');

    const { result } = await local.resolveWithRetrieval(query(), 'hybrid');

    expect(experiences.searchHybrid).toHaveBeenCalledTimes(1);
    expect(result.retrievalMode).toBe('hybrid');
  });
});

describe('Local RAG retrieval failures', () => {
  function serviceWith(parts: {
    embedQuery?: () => Promise<number[]>;
    search?: () => Promise<never[]>;
    currentRevision?: () => Promise<number>;
  }) {
    const embeddings = {
      name: 'local-transformers',
      embedQuery: parts.embedQuery ?? (async () => [1, 0]),
      embedDocument: async () => [1, 0],
      embedDocumentBatch: async () => [],
    } as EmbeddingProvider;
    return new RagLocalResolutionService(
      {
        searchVerifiedExperience: parts.search ?? (async () => []),
        searchHybrid: async () => [],
      } as never,
      new RagTextCanonicalizer(),
      { currentRevision: parts.currentRevision ?? (async () => 4) } as never,
      embeddings,
      appConfig('vector'),
    );
  }

  let errorLog: jest.SpyInstance;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports an embedding failure as EMBEDDING_UNAVAILABLE', async () => {
    const local = serviceWith({
      embedQuery: async () => {
        throw new EmbeddingUnavailableError('provider down');
      },
    });

    const result = await local.resolve(query());

    expect(result.decision).toBe(RagShadowGateDecision.UNAVAILABLE);
    expect(result.reasons).toEqual(['EMBEDDING_UNAVAILABLE']);
    expect(result.corpusRevision).toBe(4);
  });

  it('reports a failed pgvector query as PGVECTOR_UNAVAILABLE', async () => {
    const local = serviceWith({
      search: async () => {
        throw new QueryFailedError('SELECT', [], new Error('vector down'));
      },
    });

    const result = await local.resolve(query());

    expect(result.reasons).toEqual(['PGVECTOR_UNAVAILABLE']);
  });

  it('reports a failed corpus revision read as unavailable, without a revision', async () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
      syscall: 'connect',
    });
    const local = serviceWith({
      currentRevision: async () => {
        throw refused;
      },
    });

    const result = await local.resolve(query());

    expect(result.decision).toBe(RagShadowGateDecision.UNAVAILABLE);
    expect(result.reasons).toEqual(['PGVECTOR_UNAVAILABLE']);
    expect(result.corpusRevision).toBeNull();
  });

  it('propagates an unexpected error instead of calling it unavailable', async () => {
    const local = serviceWith({
      search: async () => {
        throw new TypeError('cannot read properties of undefined');
      },
    });

    await expect(local.resolve(query())).rejects.toBeInstanceOf(TypeError);
    expect(errorLog).toHaveBeenCalledWith(
      expect.stringContaining('rag_local_resolution_failed'),
    );
  });
});

describe('lexicalQueryText', () => {
  it('reads the current segment of a context envelope', () => {
    expect(lexicalQueryText(REPRESENTATION)).toBe(CURRENT);
  });

  it('keeps a plain canonical text as it is', () => {
    expect(lexicalQueryText(CURRENT)).toBe(CURRENT);
  });
});

describe('fuseHybridRows', () => {
  it('orders by reciprocal rank fusion but keeps the cosine score', () => {
    // a: vector 1          -> 1/61
    // b: vector 2, lexical 2 -> 2/62 (best)
    // c: lexical 1         -> 1/61 (ties a; a wins on the vector ranking)
    // d: vector 3          -> 1/63
    const hits = fuseHybridRows(
      [
        row('d', { vector: 3, lexical: null }, 0.9),
        row('c', { vector: null, lexical: 1 }, 0.7),
        row('b', { vector: 2, lexical: 2 }, 0.93),
        row('a', { vector: 1, lexical: null }, 0.95),
      ],
      3,
    );

    expect(hits.map((hit) => hit.experienceId)).toEqual(['b', 'a', 'c']);
    expect(hits.map((hit) => hit.score)).toEqual([0.93, 0.95, 0.7]);
    expect(hits[0]?.hybrid).toEqual({
      fusedScore: 2 / 62,
      vectorRank: 2,
      lexicalRank: 2,
      lexicalSimilarity: 0.5,
    });
    expect(hits[2]?.hybrid).toMatchObject({
      vectorRank: null,
      lexicalRank: 1,
    });
  });

  it('reads the numeric strings the pg driver returns', () => {
    const hits = fuseHybridRows(
      [
        {
          ...row('a', { vector: null, lexical: null }, 0.8),
          vectorRank: '1',
          lexicalRank: '1',
          lexicalSimilarity: '0.42',
          score: '0.8',
        },
      ],
      5,
    );

    expect(hits[0]?.score).toBe(0.8);
    expect(hits[0]?.hybrid).toEqual({
      fusedScore: 2 / 61,
      vectorRank: 1,
      lexicalRank: 1,
      lexicalSimilarity: 0.42,
    });
  });
});
