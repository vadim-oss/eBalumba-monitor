import { createHash } from 'crypto';
import {
  assignHoldoutSplits,
  DEFAULT_GOLDEN_EVERY,
} from '../dataset/holdout-split';
import {
  RAG_DATASET_SPLIT_CORPUS,
  RAG_DATASET_SPLIT_GOLDEN,
} from '../rag.constants';
import type {
  CorpusRowProblem,
  CorpusSplit,
  LabeledMessage,
} from './labeled-message';

/** Every fifth cluster is held out (the split's default). */
const CORPUS_GOLDEN_EVERY = DEFAULT_GOLDEN_EVERY;

type SplitRow = Pick<
  LabeledMessage,
  'id' | 'cluster' | 'replyTo' | 'split' | 'family'
> & { line?: number };

/**
 * The split each row must have: rows of a golden family are always held out
 * (the family measures generalisation, so none of it may sit in the corpus);
 * every other row follows the cluster-based holdout split over its cluster
 * and its reply chain (`assignHoldoutSplits`, every fifth cluster), so
 * paraphrases, reposts and a reply with its parent stay on one side. The
 * split is computed, never chosen per row: clusters are ordered by a hash of
 * their row ids, so neither the file order nor the names pick the holdout.
 */
export function expectedCorpusSplits(
  rows: readonly SplitRow[],
): Map<string, CorpusSplit> {
  const expected = new Map<string, CorpusSplit>();
  const free: SplitRow[] = [];
  for (const row of rows) {
    if (row.family) {
      expected.set(row.id, 'GOLDEN_HOLDOUT');
    } else {
      free.push(row);
    }
  }
  const assigned = assignHoldoutSplits(
    free.map((row) => ({
      id: splitKey(row.id),
      linkedIds: [
        `cluster:${row.cluster}`,
        ...(row.replyTo ? [splitKey(row.replyTo)] : []),
      ],
    })),
    { goldenEvery: CORPUS_GOLDEN_EVERY },
  );
  for (const row of free) {
    const split = assigned.get(splitKey(row.id))?.split;
    expected.set(
      row.id,
      split === RAG_DATASET_SPLIT_GOLDEN ? 'GOLDEN_HOLDOUT' : 'TRAIN',
    );
  }
  return expected;
}

function splitKey(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 16);
}

/**
 * Split problems of a file: a row whose split differs from the computed one,
 * a cluster on both sides, a reply on the other side of its parent.
 */
export function corpusSplitProblems(
  rows: readonly SplitRow[],
): CorpusRowProblem[] {
  const problems: CorpusRowProblem[] = [];
  const expected = expectedCorpusSplits(rows);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const clusterSplits = new Map<string, Set<CorpusSplit>>();
  for (const row of rows) {
    const problem = (reason: string) =>
      problems.push({ line: row.line ?? null, id: row.id, reason });
    if (expected.get(row.id) !== row.split) {
      problem(`split_not_computed: expected ${expected.get(row.id)}`);
    }
    const parent = row.replyTo ? byId.get(row.replyTo) : undefined;
    if (parent && parent.split !== row.split) {
      problem('reply_split_differs_from_parent');
    }
    const splits = clusterSplits.get(row.cluster) ?? new Set<CorpusSplit>();
    splits.add(row.split);
    clusterSplits.set(row.cluster, splits);
  }
  for (const [cluster, splits] of clusterSplits) {
    if (splits.size > 1) {
      problems.push({
        line: null,
        id: null,
        reason: `cluster_on_both_sides: ${cluster}`,
      });
    }
  }
  return problems;
}

/** The stored dataset split of a file split. */
export function datasetSplitOf(split: CorpusSplit): string {
  return split === 'GOLDEN_HOLDOUT'
    ? RAG_DATASET_SPLIT_GOLDEN
    : RAG_DATASET_SPLIT_CORPUS;
}
