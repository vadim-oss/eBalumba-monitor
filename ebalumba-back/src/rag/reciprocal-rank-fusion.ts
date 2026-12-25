/** Rank constant of reciprocal rank fusion (Cormack et al. use 60). */
export const RRF_K = 60;

export interface FusedRank {
  id: string;
  /** Sum over the rankings of `1 / (k + rank)`; ranks are 1-based. */
  score: number;
  /** Rank of the id in each input ranking, `null` where it is absent. */
  ranks: Array<number | null>;
}

/** Fused scores closer than this count as equal (floating-point sums). */
const SCORE_EPSILON = 1e-12;

/**
 * Reciprocal rank fusion of best-first rankings of ids. Each ranking adds
 * `1 / (k + rank)` for every id it contains, so an id near the top of either
 * list beats one in the middle of both, and raw scores of different scales
 * (cosine distance, trigram similarity) never need to be comparable.
 *
 * Ties are broken deterministically: the better best single rank first, then
 * the ranks compared ranking by ranking in input order (absent = worst), then
 * the id. A repeated id within one ranking keeps its first rank. Pure.
 */
export function reciprocalRankFusion(
  rankings: ReadonlyArray<readonly string[]>,
  k: number = RRF_K,
): FusedRank[] {
  if (!Number.isFinite(k) || k < 0) {
    throw new Error(`RRF k must be a non-negative number, got ${k}`);
  }
  const fused = new Map<string, FusedRank>();
  rankings.forEach((ranking, list) => {
    ranking.forEach((id, index) => {
      let entry = fused.get(id);
      if (!entry) {
        entry = { id, score: 0, ranks: rankings.map(() => null) };
        fused.set(id, entry);
      }
      if (entry.ranks[list] != null) {
        return;
      }
      const rank = index + 1;
      entry.ranks[list] = rank;
      entry.score += 1 / (k + rank);
    });
  });
  return [...fused.values()].sort(compareFused);
}

function compareFused(left: FusedRank, right: FusedRank): number {
  if (Math.abs(left.score - right.score) > SCORE_EPSILON) {
    return right.score - left.score;
  }
  const best = compareNumbers(bestRank(left), bestRank(right));
  if (best !== 0) {
    return best;
  }
  for (let list = 0; list < left.ranks.length; list += 1) {
    const diff = compareNumbers(
      rankOrWorst(left.ranks[list]),
      rankOrWorst(right.ranks[list]),
    );
    if (diff !== 0) {
      return diff;
    }
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/** Ascending order that also holds for two infinite (absent) ranks. */
function compareNumbers(left: number, right: number): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function bestRank(entry: FusedRank): number {
  return Math.min(...entry.ranks.map(rankOrWorst));
}

function rankOrWorst(rank: number | null | undefined): number {
  return rank ?? Number.POSITIVE_INFINITY;
}
