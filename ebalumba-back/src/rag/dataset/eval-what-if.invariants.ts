import type { EmojiScopeMode } from '../source-emoji-scope';
import { emojiScopedCorpus, type EvalCorpusRecord } from './eval-query';
import { datasetText } from './dataset-value';
import {
  EMOJI_SCOPE_VARIANTS,
  type GoldenInput,
  type WhatIfOutcome,
} from './eval-what-if.scoring';

export function emojiInvariants(
  goldens: GoldenInput[],
  corpus: EvalCorpusRecord[],
  ignoreMinVerifiedNeighbors: number,
  outcomes: Map<string, Map<string, WhatIfOutcome>>,
) {
  const emoji = goldens.filter((golden) => golden.emoji);
  const perVariant = EMOJI_SCOPE_VARIANTS.map((variant) => {
    const mode = variant.policy.emojiScope as EmojiScopeMode;
    const sourceCounts = emoji.map((golden) => {
      const scoped = emojiScopedCorpus({
        corpus: corpus.filter(
          (row) => row.clusterId !== datasetText(golden.item.clusterId),
        ),
        sourceEmojiScopeRequired: true,
        sourceNamespace: golden.query.sourceNamespace ?? null,
        sourceEmojiSignature: golden.query.sourceEmojiSignature ?? '',
        sourceEmojiTokens: golden.query.sourceEmojiTokens,
        emojiScope: mode,
      });
      return {
        id: golden.id,
        candidates: scoped.length,
        distinctSourceIds: new Set(
          scoped.map((row) => datasetText(row.payload.sourceId)),
        ).size,
      };
    });
    const perGolden =
      outcomes.get(variant.name) ?? new Map<string, WhatIfOutcome>();
    return {
      variant: variant.name,
      emojiGoldenInNegativeBranch: emoji.filter(
        (golden) => perGolden.get(golden.id)?.negativeBranchRan === true,
      ).length,
      distinctSourceIdsAfterPrefilter: countStats(
        sourceCounts.map((item) => item.distinctSourceIds),
      ),
      maxDistinctSourceIds: Math.max(
        0,
        ...sourceCounts.map((item) => item.distinctSourceIds),
      ),
      emojiGoldenWithEmptyScope: sourceCounts.filter(
        (item) => item.candidates === 0,
      ).length,
      cannotReachIgnoreMinVerifiedNeighbors: sourceCounts
        .filter((item) => item.distinctSourceIds < ignoreMinVerifiedNeighbors)
        .map((item) => item.id),
    };
  });
  // In this dataset the namespace is derived from the channel, so it maps to
  // exactly one sourceId; checked rather than assumed.
  const namespaceSources = new Map<string, Set<string>>();
  for (const row of corpus) {
    const namespace = datasetText(row.payload.sourceNamespace);
    const set = namespaceSources.get(namespace) ?? new Set<string>();
    set.add(datasetText(row.payload.sourceId));
    namespaceSources.set(namespace, set);
  }
  const maxSourcesPerNamespace = Math.max(
    0,
    ...[...namespaceSources.entries()]
      .filter(([namespace]) => namespace !== '' && namespace !== 'null')
      .map(([, set]) => set.size),
  );
  return {
    emojiGoldenCount: emoji.length,
    ignoreMinVerifiedNeighbors,
    maxSourcesPerNamespace,
    namespaceScopeContradiction: {
      holds: maxSourcesPerNamespace < ignoreMinVerifiedNeighbors,
      statement: `Every namespace-scoped variant keeps only neighbours of the query's sourceNamespace. A namespace has at most ${maxSourcesPerNamespace} distinct sourceId in this corpus, while negative auto-ignore requires at least ${ignoreMinVerifiedNeighbors} independent sourceId. For emoji queries negative auto-ignore is therefore unreachable under BASELINE, NAMESPACE_ONLY, NAMESPACE_TOKEN_OVERLAP and NAMESPACE_TOKEN_SET_EQUAL; only NO_EMOJI_SCOPE can satisfy it.`,
    },
    perVariant,
  };
}

function countStats(values: number[]): {
  count: number;
  min: number | null;
  median: number | null;
  max: number | null;
} {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    count: sorted.length,
    min: sorted[0] ?? null,
    median: sorted.length
      ? (sorted[Math.floor((sorted.length - 1) / 2)] ?? null)
      : null,
    max: sorted[sorted.length - 1] ?? null,
  };
}
