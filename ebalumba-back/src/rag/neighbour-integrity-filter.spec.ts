import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
} from '../common/enums';
import { filterValidNeighbours } from './neighbour-integrity-filter';
import {
  ragCandidateLimit,
  ragGateConfigFrom,
  ragGateConfigHash,
} from './rag-gate-config';
import {
  RAG_INTEGRITY_MAX_CANDIDATES,
  RAG_INTEGRITY_OVERFETCH_FACTOR,
} from './rag.constants';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  CURRENT_EXPECTED_VERSIONS,
  corruptedIntegrityRepresentation,
  currentHitVersions,
  validIntegrityRepresentation,
} from './dataset/fixtures/integrity-rows';

function hit(
  id: string,
  score: number,
  representation: Record<string, unknown> = validIntegrityRepresentation(),
  overrides: Partial<VerifiedExperienceHit> = {},
): VerifiedExperienceHit {
  return {
    experienceId: id,
    score,
    ...(representation as Pick<
      VerifiedExperienceHit,
      'claimSkeleton' | 'locationPlaceholders' | 'resolvedClaims'
    >),
    processingPath: 'DETERMINISTIC',
    messageDecision: MessageDecision.ACTIONABLE,
    messageClass: MessageClass.THREAT,
    versions: currentHitVersions(),
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: 'src',
      qualityStatus: RagQualityStatus.VERIFIED,
    },
    ...overrides,
  };
}

const bad = (id: string, score: number) =>
  hit(id, score, corruptedIntegrityRepresentation());

function filter(
  hits: VerifiedExperienceHit[],
  options: {
    topK?: number;
    candidateLimit?: number;
    retrievedCount?: number;
  } = {},
) {
  return filterValidNeighbours({
    hits,
    retrievedCount: options.retrievedCount ?? hits.length,
    topK: options.topK ?? 3,
    candidateLimit: options.candidateLimit ?? 6,
    expectedVersions: CURRENT_EXPECTED_VERSIONS,
  });
}

describe('filterValidNeighbours', () => {
  it('drops fatal neighbours, keeps score order and returns the first topK valid', () => {
    const result = filter([
      bad('x1', 0.99),
      hit('a', 0.98),
      bad('x2', 0.97),
      hit('b', 0.96),
      hit('c', 0.95),
      hit('d', 0.94),
    ]);

    expect(result.hits.map((item) => item.experienceId)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(result.integrity).toEqual({
      checked: 6,
      filtered: 2,
      reasonCounts: { TARGET_PLACEHOLDER_MISSING: 2 },
      windowExhausted: false,
    });
  });

  it('returns every valid hit of the window as conflict candidates, never an invalid or incompatible one', () => {
    const incompatible = hit('old', 0.9, validIntegrityRepresentation(), {
      versions: { ...currentHitVersions(), canonicalizerVersion: '6' },
    });
    const result = filter(
      [
        hit('a', 0.99),
        bad('x', 0.98),
        hit('b', 0.97),
        hit('c', 0.96),
        hit('d', 0.95),
        incompatible,
      ],
      { topK: 3 },
    );

    expect(result.hits.map((item) => item.experienceId)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(result.conflictCandidates.map((item) => item.experienceId)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
  });

  it('counts a hit with several fatal reasons once in filtered and once per reason', () => {
    const doubly = hit('x', 0.99, corruptedIntegrityRepresentation(), {
      versions: { ...currentHitVersions(), canonicalizerVersion: 'old' },
    });

    const result = filter([doubly, hit('a', 0.98)]);

    expect(result.integrity.filtered).toBe(1);
    expect(result.integrity.reasonCounts).toEqual({
      TARGET_PLACEHOLDER_MISSING: 1,
      INCOMPATIBLE_VERSIONS: 1,
    });
  });

  it('checks a repeated hit once', () => {
    const repeated = bad('x', 0.99);

    const result = filter([repeated, repeated, hit('a', 0.98)]);

    expect(result.integrity.checked).toBe(2);
    expect(result.integrity.filtered).toBe(1);
  });

  it('filters a neighbour without version metadata as MISSING_VERSION_METADATA', () => {
    const result = filter([hit('a', 0.99, undefined, { versions: undefined })]);

    expect(result.hits).toEqual([]);
    expect(result.integrity.reasonCounts).toEqual({
      MISSING_VERSION_METADATA: 1,
    });
  });

  it.each([
    [
      'full window, too few valid',
      6,
      [bad('x1', 1), bad('x2', 1), hit('a', 1)],
      true,
    ],
    [
      'full window, enough valid',
      6,
      [hit('a', 1), hit('b', 1), hit('c', 1)],
      false,
    ],
    ['partial window, too few valid', 4, [bad('x1', 1), hit('a', 1)], false],
  ] as const)('windowExhausted: %s', (_, retrievedCount, hits, expected) => {
    const result = filter([...hits], {
      retrievedCount,
      candidateLimit: 6,
      topK: 3,
    });

    expect(result.integrity.windowExhausted).toBe(expected);
  });

  it('keeps diagnostics free of ids and never mutates the hits', () => {
    const hits = [bad('secret-experience-id', 0.99), hit('a', 0.98)];
    const before = JSON.stringify(hits);

    const result = filter(hits);

    expect(JSON.stringify(result.integrity)).not.toContain(
      'secret-experience-id',
    );
    expect(JSON.stringify(result.integrity)).not.toContain(
      'community-integrity',
    );
    expect(JSON.stringify(hits)).toBe(before);
  });
});

describe('ragCandidateLimit', () => {
  it.each([
    [1, 4],
    [5, 20],
    [12, 48],
    [13, RAG_INTEGRITY_MAX_CANDIDATES],
    [60, 60],
  ])('topK %p → %p, never below topK', (topK, expected) => {
    expect(ragCandidateLimit(topK)).toBe(expected);
    expect(ragCandidateLimit(topK)).toBeGreaterThanOrEqual(topK);
  });

  it('is part of the gate config and its hash', () => {
    const gate = ragGateConfigFrom({
      similarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minSkeletonAgreement: 1,
      topK: 5,
    });

    expect(gate.candidateLimit).toBe(5 * RAG_INTEGRITY_OVERFETCH_FACTOR);
    expect(ragGateConfigHash(gate)).not.toBe(
      ragGateConfigHash({ ...gate, candidateLimit: gate.topK }),
    );
  });
});
