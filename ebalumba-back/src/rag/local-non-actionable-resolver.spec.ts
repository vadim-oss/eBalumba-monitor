import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
} from '../common/enums';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import { resolveNonActionableFromVerifiedNeighbors } from './local-non-actionable-resolver';

function hit(input: {
  id: string;
  score: number;
  sourceId: string;
  decision: MessageDecision;
  messageClass?: MessageClass;
  claims?: unknown[];
  quality?: string;
}): VerifiedExperienceHit {
  return {
    experienceId: input.id,
    score: input.score,
    claimSkeleton: input.claims && input.claims.length > 0 ? [{}] : [],
    locationPlaceholders: {},
    resolvedClaims: input.claims ?? [],
    processingPath: 'LLM',
    messageDecision: input.decision,
    messageClass: input.messageClass ?? MessageClass.WEATHER,
    provenance: {
      messageUnderstandingRunId: `run-${input.id}`,
      rawMessageId: `raw-${input.id}`,
      sourceId: input.sourceId,
      qualityStatus: input.quality ?? RagQualityStatus.VERIFIED,
    },
  };
}

describe('resolveNonActionableFromVerifiedNeighbors', () => {
  const weather = (id: string, sourceId: string, score = 0.99) =>
    hit({
      id,
      score,
      sourceId,
      decision: MessageDecision.NON_ACTIONABLE,
      messageClass: MessageClass.WEATHER,
    });

  it('accepts verified non-actionable neighbours', () => {
    const result = resolveNonActionableFromVerifiedNeighbors({
      hits: [weather('a', 's1'), weather('b', 's2'), weather('c', 's3')],
      ignoreSimilarityThreshold: 0.98,
      conflictSimilarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minClassAgreement: 1,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.messageClass).toBe(MessageClass.WEATHER);
    }
  });

  it('rejects when a close actionable neighbour conflicts', () => {
    const result = resolveNonActionableFromVerifiedNeighbors({
      hits: [
        weather('a', 's1'),
        weather('b', 's2'),
        weather('c', 's3'),
        hit({
          id: 'd',
          score: 0.96,
          sourceId: 's4',
          decision: MessageDecision.ACTIONABLE,
          messageClass: MessageClass.THREAT,
          claims: [{ kind: 'THREAT' }],
        }),
      ],
      ignoreSimilarityThreshold: 0.98,
      conflictSimilarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minClassAgreement: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reasons).toContain('CONFLICTING_ACTIONABLE');
    }
  });

  it('ignores CANDIDATE and UNRESOLVED neighbours for auto-ignore', () => {
    const result = resolveNonActionableFromVerifiedNeighbors({
      hits: [
        weather('a', 's1'),
        weather('b', 's2'),
        hit({
          id: 'c',
          score: 0.99,
          sourceId: 's3',
          decision: MessageDecision.UNRESOLVED,
          quality: RagQualityStatus.CANDIDATE,
        }),
      ],
      ignoreSimilarityThreshold: 0.98,
      conflictSimilarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minClassAgreement: 1,
    });
    expect(result.ok).toBe(false);
  });

  it('blocks auto-ignore when a close CANDIDATE is actionable', () => {
    const result = resolveNonActionableFromVerifiedNeighbors({
      hits: [
        weather('a', 's1'),
        weather('b', 's2'),
        weather('c', 's3'),
        hit({
          id: 'd',
          score: 0.96,
          sourceId: 's4',
          decision: MessageDecision.ACTIONABLE,
          messageClass: MessageClass.THREAT,
          claims: [{ kind: 'THREAT' }],
          quality: RagQualityStatus.CANDIDATE,
        }),
      ],
      ignoreSimilarityThreshold: 0.98,
      conflictSimilarityThreshold: 0.95,
      minVerifiedNeighbors: 3,
      minClassAgreement: 1,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reasons).toContain('CONFLICTING_ACTIONABLE');
    }
  });

  describe('class agreement share', () => {
    const news = (id: string, sourceId: string) =>
      hit({
        id,
        score: 0.99,
        sourceId,
        decision: MessageDecision.NON_ACTIONABLE,
        messageClass: MessageClass.NEWS,
      });
    const resolve = (
      hits: VerifiedExperienceHit[],
      minClassAgreement: number,
    ) =>
      resolveNonActionableFromVerifiedNeighbors({
        hits,
        ignoreSimilarityThreshold: 0.98,
        conflictSimilarityThreshold: 0.95,
        minVerifiedNeighbors: 3,
        minClassAgreement,
      });
    const threeToOne = [
      weather('a', 's1'),
      weather('b', 's2'),
      weather('c', 's3'),
      news('d', 's4'),
    ];

    it('rejects any disagreement at the default share of 1', () => {
      const result = resolve(threeToOne, 1);
      expect(result).toEqual({ ok: false, reasons: ['CLASS_DISAGREEMENT'] });
    });

    it('accepts the top class when its share reaches the setting', () => {
      const result = resolve(threeToOne, 0.75);
      expect(result).toMatchObject({
        ok: true,
        messageClass: MessageClass.WEATHER,
        neighbourCount: 4,
      });
    });

    it('rejects the top class when its share is below the setting', () => {
      const result = resolve(threeToOne, 0.8);
      expect(result).toEqual({ ok: false, reasons: ['CLASS_DISAGREEMENT'] });
    });

    it('rejects a tie between the top classes at any share', () => {
      const tied = [
        weather('a', 's1'),
        weather('b', 's2'),
        news('c', 's3'),
        news('d', 's4'),
      ];
      expect(resolve(tied, 0.5)).toEqual({
        ok: false,
        reasons: ['CLASS_DISAGREEMENT'],
      });
    });
  });
});
