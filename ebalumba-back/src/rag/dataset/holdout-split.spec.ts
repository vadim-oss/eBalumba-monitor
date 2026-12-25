import {
  RAG_DATASET_SPLIT_CORPUS,
  RAG_DATASET_SPLIT_GOLDEN,
} from '../rag.constants';
import { assignHoldoutSplits } from './holdout-split';

describe('assignHoldoutSplits', () => {
  it('keeps a reply chain and its duplicates in one cluster and one split', () => {
    const assignments = assignHoldoutSplits(
      [
        { id: 'm1' },
        { id: 'm2', linkedIds: ['m1'] },
        { id: 'm3', linkedIds: ['m2'] },
        { id: 'm4', linkedIds: ['m3'] },
        { id: 'other' },
      ],
      { goldenEvery: 2 },
    );
    const chain = ['m1', 'm2', 'm3', 'm4'].map((id) => assignments.get(id));
    expect(new Set(chain.map((item) => item?.clusterId))).toEqual(
      new Set(['m1']),
    );
    expect(new Set(chain.map((item) => item?.split)).size).toBe(1);
    expect(assignments.get('other')?.clusterId).toBe('other');
  });

  it('joins rows that reference the same id outside the dataset', () => {
    const assignments = assignHoldoutSplits([
      { id: 'b', linkedIds: ['missing-parent'] },
      { id: 'c', linkedIds: ['missing-parent'] },
    ]);
    expect(assignments.get('b')?.clusterId).toBe('b');
    expect(assignments.get('c')?.clusterId).toBe('b');
    expect(assignments.has('missing-parent')).toBe(false);
  });

  it('sends every n-th cluster, ordered by cluster id, to the golden holdout', () => {
    const items = ['e', 'a', 'd', 'b', 'f', 'c'].map((id) => ({ id }));
    const assignments = assignHoldoutSplits(items, { goldenEvery: 3 });
    const golden = [...assignments.entries()]
      .filter(([, value]) => value.split === RAG_DATASET_SPLIT_GOLDEN)
      .map(([id]) => id)
      .sort();
    expect(golden).toEqual(['a', 'd']);
    expect(assignments.get('b')?.split).toBe(RAG_DATASET_SPLIT_CORPUS);
  });

  it('is independent of input order', () => {
    const items = [
      { id: 'x1' },
      { id: 'x2', linkedIds: ['x1'] },
      { id: 'y1' },
      { id: 'z1' },
      { id: 'z2', linkedIds: ['z1'] },
    ];
    const forward = assignHoldoutSplits(items, { goldenEvery: 2 });
    const backward = assignHoldoutSplits([...items].reverse(), {
      goldenEvery: 2,
    });
    expect(Object.fromEntries(backward)).toEqual(Object.fromEntries(forward));
  });

  it('rejects a non-positive period', () => {
    expect(() =>
      assignHoldoutSplits([{ id: 'a' }], { goldenEvery: 0 }),
    ).toThrow(/goldenEvery/);
  });
});
