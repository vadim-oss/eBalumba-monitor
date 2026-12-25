import { MessageDecision, RagShadowGateDecision } from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { RagCompatibilityFilter } from '../rag.constants';
import {
  evaluateLocalResolution,
  type LocalResolutionPolicy,
  type LocalResolutionQuery,
} from '../local-resolution-core';
import {
  compareResolvedClaims,
  falseEndMismatches,
} from '../rag-claim-comparison';
import { searchVerifiedInMemory, type EvalCorpusRecord } from './eval-query';
import { distribution, pushScore, round } from './eval-dataset';
import { datasetText } from './dataset-value';
import type { LabeledDatasetRow } from './labeled-dataset';

export interface WhatIfVariant {
  name: string;
  policy: LocalResolutionPolicy;
  note: string;
}

/** Emoji scope variants; everything else is the runtime policy. */
export const EMOJI_SCOPE_VARIANTS: readonly WhatIfVariant[] = [
  {
    name: 'BASELINE',
    policy: { emojiScope: 'EXACT_SIGNATURE' },
    note: 'Runtime: same sourceNamespace and exact ordered emoji signature.',
  },
  {
    name: 'NAMESPACE_ONLY',
    policy: { emojiScope: 'NAMESPACE_ONLY' },
    note: 'Same sourceNamespace; the signature does not filter.',
  },
  {
    name: 'NAMESPACE_TOKEN_OVERLAP',
    policy: { emojiScope: 'NAMESPACE_TOKEN_OVERLAP' },
    note: 'Same sourceNamespace and at least one shared emoji token (order and repeats ignored).',
  },
  {
    name: 'NAMESPACE_TOKEN_SET_EQUAL',
    policy: { emojiScope: 'NAMESPACE_TOKEN_SET_EQUAL' },
    note: 'Same sourceNamespace and equal emoji token sets (order and repeats ignored).',
  },
  {
    name: 'NO_EMOJI_SCOPE',
    policy: { emojiScope: 'NONE' },
    note: 'No emoji prefilter. Diagnostic upper bound only, not a runtime proposal.',
  },
];

/** Blocker slice; emoji scope stays at the runtime policy. */
export const BLOCKER_VARIANTS: readonly WhatIfVariant[] = [
  {
    name: 'BASELINE_BLOCKERS',
    policy: { emojiScope: 'EXACT_SIGNATURE', unresolvedFragmentsBlock: true },
    note: 'Runtime blockers.',
  },
  {
    name: 'NO_UNRESOLVED_FRAGMENTS_BLOCKER',
    policy: { emojiScope: 'EXACT_SIGNATURE', unresolvedFragmentsBlock: false },
    note: 'UNRESOLVED_FRAGMENTS blocks neither branch.',
  },
];

export interface WhatIfOutcome {
  decision: RagShadowGateDecision;
  messageClass: string | null;
  correct: boolean;
  falseActionable: boolean;
  falseNonActionable: boolean;
  falseEnd: boolean;
  reasons: string[];
  /** Raw retrieval scores: the first topK candidates before integrity filtering. */
  topScores: number[];
  /** Scores of the Top-K valid neighbours passed to consensus. */
  resolutionTopScores: number[];
  negativeBranchRan: boolean;
}

export interface VariantSummary {
  name: string;
  note: string;
  policy: LocalResolutionPolicy;
  acceptedActionable: number;
  acceptedNonActionable: number;
  accepted: number;
  correct: number;
  incorrect: number;
  precision: number | null;
  coverage: number;
  falseActionable: number;
  falseNonActionable: number;
  falseEnd: number;
  rejectionReasons: Record<string, number>;
  similarity: Record<'top1' | 'top3' | 'top5', ReturnType<typeof distribution>>;
  changedFromBaseline: Array<{ id: string; from: string; to: string }>;
}

export interface GoldenInput {
  item: LabeledDatasetRow;
  id: string;
  query: LocalResolutionQuery;
  embedding: number[];
  emoji: boolean;
  referenceDecision: MessageDecision | null;
  reference: ResolvedClaim[];
}

export function scoreGolden(
  golden: GoldenInput,
  corpus: EvalCorpusRecord[],
  gate: Parameters<typeof evaluateLocalResolution>[0]['gate'],
  policy: LocalResolutionPolicy,
  expectedVersions: RagCompatibilityFilter,
): WhatIfOutcome {
  const hits = searchVerifiedInMemory({
    corpus,
    embedding: golden.embedding,
    excludeClusterId: datasetText(golden.item.clusterId),
    candidateLimit: gate.candidateLimit,
    sourceEmojiScopeRequired: golden.emoji,
    sourceNamespace: golden.query.sourceNamespace ?? null,
    sourceEmojiSignature: golden.query.sourceEmojiSignature ?? '',
    sourceEmojiTokens: golden.query.sourceEmojiTokens,
    emojiScope: policy.emojiScope,
  });
  const decided = evaluateLocalResolution({
    query: golden.query,
    hits,
    gate,
    expectedVersions,
    policy,
  });
  const placeholders = golden.query.locationPlaceholders;
  let correct = false;
  let falseActionable = false;
  let falseNonActionable = false;
  let falseEnd = false;
  if (decided.decision === RagShadowGateDecision.ACCEPTED_ACTIONABLE) {
    const comparison = compareResolvedClaims({
      candidate: decided.claims,
      reference: golden.reference,
      candidatePlaceholders: placeholders,
      referencePlaceholders: placeholders,
    });
    correct =
      comparison.exactMatch &&
      golden.referenceDecision === MessageDecision.ACTIONABLE;
    falseActionable = golden.referenceDecision !== MessageDecision.ACTIONABLE;
    falseEnd = falseEndMismatches({
      candidate: decided.claims,
      reference: golden.reference,
    });
  } else if (
    decided.decision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE
  ) {
    correct = golden.referenceDecision === MessageDecision.NON_ACTIONABLE;
    falseNonActionable =
      golden.referenceDecision === MessageDecision.ACTIONABLE;
  }
  return {
    decision: decided.decision,
    messageClass: decided.messageClass,
    correct,
    falseActionable,
    falseNonActionable,
    falseEnd,
    reasons: decided.reasons,
    topScores: hits.slice(0, gate.topK).map((hit) => round(hit.score)),
    resolutionTopScores: decided.neighbors.map((item) => round(item.score)),
    negativeBranchRan: decided.branchesRun.nonActionable,
  };
}

export function summarize(
  variant: WhatIfVariant,
  perGolden: Map<string, WhatIfOutcome>,
  goldenCount: number,
  gate: { similarityThreshold: number; ignoreSimilarityThreshold: number },
): VariantSummary {
  const all = [...perGolden.values()];
  const acceptedActionable = all.filter(
    (item) => item.decision === RagShadowGateDecision.ACCEPTED_ACTIONABLE,
  ).length;
  const acceptedNonActionable = all.filter(
    (item) => item.decision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
  ).length;
  const accepted = acceptedActionable + acceptedNonActionable;
  const correct = all.filter((item) => item.correct).length;
  const rejectionReasons: Record<string, number> = {};
  const scores: Record<'top1' | 'top3' | 'top5', number[]> = {
    top1: [],
    top3: [],
    top5: [],
  };
  for (const item of all) {
    if (item.decision === RagShadowGateDecision.REJECTED) {
      for (const reason of item.reasons) {
        rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1;
      }
    }
    pushScore(scores.top1, item.topScores[0]);
    pushScore(scores.top3, item.topScores[2]);
    pushScore(scores.top5, item.topScores[4]);
  }
  return {
    name: variant.name,
    note: variant.note,
    policy: variant.policy,
    acceptedActionable,
    acceptedNonActionable,
    accepted,
    correct,
    incorrect: accepted - correct,
    precision: accepted === 0 ? null : round(correct / accepted),
    coverage: goldenCount === 0 ? 0 : round(accepted / goldenCount),
    falseActionable: all.filter((item) => item.falseActionable).length,
    falseNonActionable: all.filter((item) => item.falseNonActionable).length,
    falseEnd: all.filter((item) => item.falseEnd).length,
    rejectionReasons,
    similarity: {
      top1: distribution(scores.top1, gate),
      top3: distribution(scores.top3, gate),
      top5: distribution(scores.top5, gate),
    },
    changedFromBaseline: [],
  };
}
