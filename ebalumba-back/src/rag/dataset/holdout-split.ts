import {
  RAG_DATASET_SPLIT_CORPUS,
  RAG_DATASET_SPLIT_GOLDEN,
} from '../rag.constants';

export type HoldoutSplit =
  typeof RAG_DATASET_SPLIT_GOLDEN | typeof RAG_DATASET_SPLIT_CORPUS;

export interface HoldoutSplitItem {
  id: string;
  /**
   * Ids this row must share a split with: its reply ancestors, exact or near
   * duplicates, other revisions of the same post. Ids that are not rows of
   * the dataset still connect the rows that reference them.
   */
  linkedIds?: readonly string[];
}

export interface HoldoutAssignment {
  clusterId: string;
  split: HoldoutSplit;
}

export const DEFAULT_GOLDEN_EVERY = 5;

/**
 * Cluster-based holdout split. Rows connected through `linkedIds` form one
 * cluster, and a whole cluster goes either to the golden holdout or to the
 * retrieval corpus, so a reply, a duplicate or a repost can never leak the
 * answer of a golden row into the corpus it is evaluated against.
 *
 * Deterministic: a cluster is named after its smallest member id, clusters
 * are ordered by that name, and every `goldenEvery`-th cluster (starting with
 * the first) becomes GOLDEN_HOLDOUT.
 */
export function assignHoldoutSplits(
  items: readonly HoldoutSplitItem[],
  options: { goldenEvery?: number } = {},
): Map<string, HoldoutAssignment> {
  const goldenEvery = options.goldenEvery ?? DEFAULT_GOLDEN_EVERY;
  if (!Number.isInteger(goldenEvery) || goldenEvery < 1) {
    throw new Error(
      `goldenEvery must be a positive integer, got ${goldenEvery}`,
    );
  }
  const clusters = new UnionFind();
  for (const item of items) {
    clusters.add(item.id);
    for (const linked of item.linkedIds ?? []) {
      clusters.union(item.id, linked);
    }
  }
  const members = new Map<string, string[]>();
  for (const item of items) {
    const root = clusters.find(item.id);
    const list = members.get(root) ?? [];
    list.push(item.id);
    members.set(root, list);
  }
  const named = [...members.values()]
    .map((ids) => ({ clusterId: [...ids].sort(compare)[0], ids }))
    .sort((left, right) => compare(left.clusterId, right.clusterId));
  const assignments = new Map<string, HoldoutAssignment>();
  named.forEach((cluster, index) => {
    const split: HoldoutSplit =
      index % goldenEvery === 0
        ? RAG_DATASET_SPLIT_GOLDEN
        : RAG_DATASET_SPLIT_CORPUS;
    for (const id of cluster.ids) {
      assignments.set(id, { clusterId: cluster.clusterId, split });
    }
  });
  return assignments;
}

class UnionFind {
  private readonly parent = new Map<string, string>();

  add(id: string): void {
    if (!this.parent.has(id)) {
      this.parent.set(id, id);
    }
  }

  find(id: string): string {
    this.add(id);
    let root = id;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root) as string;
    }
    let current = id;
    while (current !== root) {
      const next = this.parent.get(current) as string;
      this.parent.set(current, root);
      current = next;
    }
    return root;
  }

  union(left: string, right: string): void {
    const a = this.find(left);
    const b = this.find(right);
    if (a !== b) {
      this.parent.set(b, a);
    }
  }
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
