import { MessageClass, MessageDecision } from '../../common/enums';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  RAG_EMBEDDING_VERSION,
} from '../rag.constants';
import { DEFAULT_EVAL_SETTINGS } from '../dataset/eval-dataset';
import { buildEvalReport } from '../dataset/eval-report';
import { GoldenEvalMetrics } from '../dataset/eval-report.metrics';
import { LabeledDatasetRowSchema } from '../dataset/labeled-dataset';
import {
  liveEvalCounts,
  type EmbeddingSpace,
  type LiveGoldenRow,
} from './corpus-golden-eval';

const EXPECTED: EmbeddingSpace = {
  embeddingProvider: 'local-transformers',
  embeddingModel: DEFAULT_EMBEDDING_MODEL,
  embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
};

function goldenRow(
  overrides: {
    embedding?: Partial<EmbeddingSpace>;
    messageDecision?: string | null;
    messageClass?: string | null;
  } = {},
): LiveGoldenRow {
  return {
    embedding: { ...EXPECTED, ...overrides.embedding },
    item: LabeledDatasetRowSchema.parse({
      id: 'weather-bayside',
      text: 'Lovely sunny afternoon in Bayside',
      resolvedClaims: [],
      messageDecision:
        'messageDecision' in overrides
          ? overrides.messageDecision
          : MessageDecision.NON_ACTIONABLE,
      messageClass:
        'messageClass' in overrides
          ? overrides.messageClass
          : MessageClass.WEATHER,
    }),
  };
}

function reportOf(counts: ReturnType<typeof liveEvalCounts>) {
  const gate = DEFAULT_EVAL_SETTINGS.defaultGate;
  return buildEvalReport(
    {
      manifest: {
        datasetVersion: 'spec',
        sourceDumpHash: '',
        embeddingModel: EXPECTED.embeddingModel,
        embeddingRevision: RAG_EMBEDDING_VERSION,
        reviewed: true,
      },
      gate,
      ...counts,
    },
    new GoldenEvalMetrics(gate.candidateLimit),
    DEFAULT_EVAL_SETTINGS,
    false,
  );
}

describe('live golden eval acceptance inputs', () => {
  it('counts a golden row as reviewed when its message-level label is complete', () => {
    const counts = liveEvalCounts({
      golden: [goldenRow(), goldenRow()],
      verifiedCorpusCount: 3,
      incompatibleVerifiedCount: 0,
      expected: EXPECTED,
    });

    expect(counts).toEqual({
      goldenCount: 2,
      verifiedCorpusCount: 3,
      reviewedGoldenCount: 2,
      embeddingCompatible: true,
      failReasons: [],
    });
    expect(reportOf(counts).acceptance).toMatchObject({
      reviewedGolden: true,
      embeddingCompatible: true,
    });
  });

  it('fails the reviewed-golden criterion when no golden row carries a label', () => {
    const counts = liveEvalCounts({
      golden: [
        goldenRow({ messageDecision: null, messageClass: null }),
        goldenRow({ messageDecision: MessageDecision.UNRESOLVED }),
      ],
      verifiedCorpusCount: 3,
      incompatibleVerifiedCount: 0,
      expected: EXPECTED,
    });

    expect(counts.reviewedGoldenCount).toBe(0);
    expect(counts.failReasons).toEqual(['no_manually_reviewed_golden']);
    const report = reportOf(counts);
    expect(report.acceptance.reviewedGolden).toBe(false);
    expect(report.acceptance.passed).toBe(false);
  });

  it('fails the embedding criterion when a golden row is in another space', () => {
    const counts = liveEvalCounts({
      golden: [
        goldenRow(),
        goldenRow({ embedding: { embeddingModel: 'other' } }),
      ],
      verifiedCorpusCount: 3,
      incompatibleVerifiedCount: 0,
      expected: EXPECTED,
    });

    expect(counts.embeddingCompatible).toBe(false);
    expect(counts.failReasons).toEqual(['incompatible_embedding_metadata']);
    const report = reportOf(counts);
    expect(report.acceptance.embeddingCompatible).toBe(false);
    expect(report.acceptance.passed).toBe(false);
  });

  it('fails the embedding criterion when an active VERIFIED row is in another space', () => {
    const counts = liveEvalCounts({
      golden: [goldenRow()],
      verifiedCorpusCount: 3,
      incompatibleVerifiedCount: 1,
      expected: EXPECTED,
    });

    expect(counts.embeddingCompatible).toBe(false);
    expect(reportOf(counts).acceptance.embeddingCompatible).toBe(false);
  });

  it('reports an empty corpus and an empty holdout', () => {
    const counts = liveEvalCounts({
      golden: [],
      verifiedCorpusCount: 0,
      incompatibleVerifiedCount: 0,
      expected: EXPECTED,
    });

    expect(counts.failReasons).toEqual([
      'goldenCount=0',
      'verifiedCorpusCount=0',
      'no_manually_reviewed_golden',
    ]);
  });
});
