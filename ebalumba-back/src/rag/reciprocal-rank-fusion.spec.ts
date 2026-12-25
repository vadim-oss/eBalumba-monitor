import { reciprocalRankFusion, RRF_K } from './reciprocal-rank-fusion';

describe('reciprocalRankFusion', () => {
  it('uses k = 60 by default', () => {
    expect(RRF_K).toBe(60);
  });

  it('sums 1 / (k + rank) per ranking with hand-computed scores and order', () => {
    // vector:  a=1 b=2 c=3 d=4; lexical: c=1 e=2 a=3
    // a = 1/61 + 1/63, c = 1/63 + 1/61 (tie with a), b = 1/62,
    // e = 1/62 (tie with b), d = 1/64.
    const fused = reciprocalRankFusion([
      ['a', 'b', 'c', 'd'],
      ['c', 'e', 'a'],
    ]);

    expect(fused.map((item) => item.id)).toEqual(['a', 'c', 'b', 'e', 'd']);
    expect(fused.map((item) => item.ranks)).toEqual([
      [1, 3],
      [3, 1],
      [2, null],
      [null, 2],
      [4, null],
    ]);
    expect(fused[0]?.score).toBeCloseTo(1 / 61 + 1 / 63, 15);
    expect(fused[1]?.score).toBeCloseTo(1 / 61 + 1 / 63, 15);
    expect(fused[2]?.score).toBeCloseTo(1 / 62, 15);
    expect(fused[3]?.score).toBeCloseTo(1 / 62, 15);
    expect(fused[4]?.score).toBeCloseTo(1 / 64, 15);
  });

  it('lets an id found by both rankings beat the top of one ranking', () => {
    // x = 1/61 = 0.016393; y = 1/62 + 1/62 = 0.032258.
    const fused = reciprocalRankFusion([
      ['x', 'y'],
      ['z', 'y'],
    ]);

    expect(fused.map((item) => item.id)).toEqual(['y', 'x', 'z']);
  });

  it('breaks ties by the better best rank before the ranking order', () => {
    // k = 0 keeps the sums exact: p = 1/1 + 1/4 = 1.25, r = 1/4 + 1/1 = 1.25,
    // q = 1/2 + 1/2 = 1, s = 1/3 (ranking 0), t = 1/3 (ranking 1).
    const fused = reciprocalRankFusion(
      [
        ['p', 'q', 's', 'r'],
        ['r', 'q', 't', 'p'],
      ],
      0,
    );

    // p and r tie at 1.25 with best rank 1 each: p ranks better in ranking 0.
    // s and t tie at 1/3 with best rank 3 each: t is absent from ranking 0.
    expect(fused.map((item) => item.id)).toEqual(['p', 'r', 'q', 's', 't']);
    expect(fused[0]?.score).toBe(1.25);
    expect(fused[1]?.score).toBe(1.25);
    expect(fused[2]?.score).toBe(1);
  });

  it('on a full tie, ranks the id of the earlier ranking first', () => {
    // m and n both score 1/61 with best rank 1: ranking 0 decides.
    expect(reciprocalRankFusion([['m'], ['n']]).map((item) => item.id)).toEqual(
      ['m', 'n'],
    );
    expect(reciprocalRankFusion([['n'], ['m']]).map((item) => item.id)).toEqual(
      ['n', 'm'],
    );
  });

  it('keeps the first rank of an id repeated in one ranking', () => {
    const fused = reciprocalRankFusion([['a', 'b', 'a']]);

    expect(fused).toEqual([
      { id: 'a', score: 1 / 61, ranks: [1] },
      { id: 'b', score: 1 / 62, ranks: [2] },
    ]);
  });

  it('returns nothing for empty rankings and rejects a negative k', () => {
    expect(reciprocalRankFusion([[], []])).toEqual([]);
    expect(() => reciprocalRankFusion([['a']], -1)).toThrow(/non-negative/);
  });
});
