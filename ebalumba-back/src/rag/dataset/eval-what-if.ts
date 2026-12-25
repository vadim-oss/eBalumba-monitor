import { writeFile } from 'fs/promises';
import { join } from 'path';
import { isMessageDecision } from '../../common/enums';
import {
  DEFAULT_EMBEDDING_MODEL,
  RAG_EVALUATOR_VERSION,
} from '../rag.constants';
import { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import {
  EVAL_INPUT_LIMITATIONS,
  localResolutionQueryFromDatasetRow,
} from './eval-query';
import {
  DEFAULT_EVAL_SETTINGS,
  defaultEmbedQuery,
  type EvalDataset,
  type EvalSettings,
  loadEvalDataset,
} from './eval-dataset';
import {
  BLOCKER_VARIANTS,
  EMOJI_SCOPE_VARIANTS,
  scoreGolden,
  summarize,
  type GoldenInput,
  type VariantSummary,
  type WhatIfOutcome,
  type WhatIfVariant,
} from './eval-what-if.scoring';
import { emojiInvariants } from './eval-what-if.invariants';

export const EVAL_WHAT_IF_REPORT = 'eval-what-if.json';
export const EVAL_WHAT_IF_DETAILS = 'eval-what-if-details.jsonl';
export const EVAL_WHAT_IF_MARKDOWN = 'eval-what-if.md';

type EmbedQuery = (text: string) => Promise<number[]>;
/** Outcome per golden id, per variant name. */
type VariantOutcomes = Map<string, Map<string, WhatIfOutcome>>;

/** What `rag:eval:what-if` writes as `eval-what-if.json`. */
export interface EvalWhatIfReport {
  evaluatorVersion: string;
  evaluatedAt: string;
  readOnly: string;
  goldenCount: number;
  emojiGoldenCount: number;
  verifiedCorpusCount: number;
  thresholds: { actionable: number; ignore: number };
  gateConfig: EvalDataset['gate'];
  definitions: typeof WHAT_IF_DEFINITIONS;
  emojiScopeVariants: VariantSummary[];
  blockerVariants: VariantSummary[];
  invariants: ReturnType<typeof emojiInvariants>;
  inputLimitations: string[];
}

const WHAT_IF_DEFINITIONS = {
  correct:
    'ACTIONABLE accepted with claims exactly matching an ACTIONABLE reference, or NON_ACTIONABLE accepted for a NON_ACTIONABLE reference.',
  falseActionable: 'ACTIONABLE accepted while the reference is not ACTIONABLE.',
  falseNonActionable:
    'NON_ACTIONABLE accepted while the reference is ACTIONABLE (a missed threat).',
  falseEnd: 'Accepted ACTIONABLE claims contain an END the reference does not.',
  precision: 'correct / accepted',
  coverage: 'accepted / goldenCount',
};

/**
 * Read-only what-if eval: the same golden rows, embeddings and gate thresholds
 * as rag:eval, scored under alternative emoji-scope and blocker policies. It
 * measures policies; it neither selects nor applies one. Nothing in the
 * dataset (manifest, rows) or in PostgreSQL is written; only the
 * three what-if report files are.
 */
export async function evaluateWhatIf(
  goldenDir: string,
  deps: {
    embedQuery?: EmbedQuery;
    settings?: EvalSettings;
  } = {},
): Promise<EvalWhatIfReport> {
  const settings = deps.settings ?? DEFAULT_EVAL_SETTINGS;
  const data = await loadEvalDataset(
    goldenDir,
    'eval-what-if',
    settings.defaultGate,
  );
  if (data.failReasons.length > 0) {
    throw new Error(
      `eval-what-if refused: the dataset is not evaluable (${data.failReasons.join(', ')})`,
    );
  }
  const embedQuery =
    deps.embedQuery ??
    (await defaultEmbedQuery(
      data.manifest.embeddingModel ?? DEFAULT_EMBEDDING_MODEL,
      settings.embeddingCacheDir,
    ));
  const goldens = await goldenInputs(data, embedQuery);
  const outcomes: VariantOutcomes = new Map();
  const emojiVariants = runVariants(
    EMOJI_SCOPE_VARIANTS,
    goldens,
    data,
    outcomes,
  );
  const blockerVariants = runVariants(
    BLOCKER_VARIANTS,
    goldens,
    data,
    outcomes,
  );
  const invariants = emojiInvariants(
    goldens,
    data.corpusRecords,
    data.gate.ignoreMinVerifiedNeighbors,
    outcomes,
  );
  const report: EvalWhatIfReport = {
    evaluatorVersion: RAG_EVALUATOR_VERSION,
    evaluatedAt: new Date().toISOString(),
    readOnly:
      'No manifest, dataset row or PostgreSQL change; runtime policy unchanged.',
    goldenCount: goldens.length,
    emojiGoldenCount: goldens.filter((golden) => golden.emoji).length,
    verifiedCorpusCount: data.verifiedCorpusCount,
    thresholds: {
      actionable: data.gate.similarityThreshold,
      ignore: data.gate.ignoreSimilarityThreshold,
    },
    gateConfig: data.gate,
    definitions: WHAT_IF_DEFINITIONS,
    emojiScopeVariants: emojiVariants,
    blockerVariants,
    invariants,
    inputLimitations: [...EVAL_INPUT_LIMITATIONS],
  };
  await writeFile(
    join(goldenDir, EVAL_WHAT_IF_REPORT),
    JSON.stringify(report, null, 2),
    'utf8',
  );
  await writeFile(
    join(goldenDir, EVAL_WHAT_IF_DETAILS),
    goldens.map((golden) => whatIfDetailLine(golden, outcomes)).join(''),
    'utf8',
  );
  await writeFile(
    join(goldenDir, EVAL_WHAT_IF_MARKDOWN),
    whatIfMarkdown(report),
    'utf8',
  );
  return report;
}

async function goldenInputs(
  data: EvalDataset,
  embedQuery: EmbedQuery,
): Promise<GoldenInput[]> {
  const canonicalizer = new RagTextCanonicalizer();
  const goldens: GoldenInput[] = [];
  for (const item of data.goldenRecords) {
    const { query } = localResolutionQueryFromDatasetRow(item, canonicalizer);
    goldens.push({
      item,
      id: item.id,
      query,
      // One query embedding per golden, shared by every variant.
      embedding: await embedQuery(query.contextRepresentation),
      emoji: query.sourceEmojiScopeRequired === true,
      referenceDecision: isMessageDecision(item.messageDecision)
        ? item.messageDecision
        : null,
      reference: item.resolvedClaims ?? [],
    });
  }
  return goldens;
}

/**
 * Scores every golden under each variant, records the outcomes and marks the
 * goldens whose decision differs from the first (baseline) variant.
 */
function runVariants(
  variants: readonly WhatIfVariant[],
  goldens: GoldenInput[],
  data: EvalDataset,
  outcomes: VariantOutcomes,
): VariantSummary[] {
  const summaries = variants.map((variant) => {
    const perGolden = new Map<string, WhatIfOutcome>();
    for (const golden of goldens) {
      perGolden.set(
        golden.id,
        scoreGolden(
          golden,
          data.corpusRecords,
          data.gate,
          variant.policy,
          data.expectedVersions,
        ),
      );
    }
    outcomes.set(variant.name, perGolden);
    return summarize(variant, perGolden, goldens.length, data.gate);
  });
  const baseline =
    outcomes.get(variants[0]?.name ?? '') ?? new Map<string, WhatIfOutcome>();
  for (const summary of summaries) {
    const current =
      outcomes.get(summary.name) ?? new Map<string, WhatIfOutcome>();
    summary.changedFromBaseline = goldens.flatMap((golden) => {
      const from = baseline.get(golden.id)?.decision;
      const to = current.get(golden.id)?.decision;
      return from && to && from !== to ? [{ id: golden.id, from, to }] : [];
    });
  }
  return summaries;
}

function whatIfDetailLine(
  golden: GoldenInput,
  outcomes: VariantOutcomes,
): string {
  const variants = Object.fromEntries(
    [...outcomes.entries()].map(([name, perGolden]) => {
      const outcome = perGolden.get(golden.id);
      return [
        name,
        outcome && {
          decision: outcome.decision,
          messageClass: outcome.messageClass,
          correct: outcome.correct,
          topScores: outcome.topScores,
          resolutionTopScores: outcome.resolutionTopScores,
          reasons: outcome.reasons,
        },
      ];
    }),
  );
  return `${JSON.stringify({
    id: golden.id,
    emoji: golden.emoji,
    referenceDecision: golden.referenceDecision,
    referenceClass: golden.item.messageClass ?? null,
    variants,
  })}\n`;
}

function whatIfMarkdown(report: EvalWhatIfReport): string {
  const row = (item: VariantSummary) =>
    `| ${item.name} | ${item.acceptedActionable} | ${item.acceptedNonActionable} | ${item.correct} | ${item.incorrect} | ${item.precision ?? 'n/a'} | ${item.coverage} | ${item.falseActionable} | ${item.falseNonActionable} | ${item.falseEnd} | ${item.changedFromBaseline.length} |`;
  const header =
    '| Variant | Acc. actionable | Acc. non-actionable | Correct | Incorrect | Precision | Coverage | False actionable | False non-actionable | False END | Changed vs baseline |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|';
  const invariant = report.invariants;
  return [
    '# RAG eval what-if (read-only)',
    '',
    `Golden ${report.goldenCount} (emoji ${report.emojiGoldenCount}), VERIFIED corpus ${report.verifiedCorpusCount}. Thresholds: actionable ${report.thresholds.actionable}, ignore ${report.thresholds.ignore}. The dataset and runtime were left untouched.`,
    '',
    '## Emoji scope variants',
    '',
    header,
    ...report.emojiScopeVariants.map(row),
    '',
    '`NO_EMOJI_SCOPE` is a diagnostic upper bound, not a runtime proposal.',
    '',
    '## Blocker slice (runtime emoji scope)',
    '',
    header,
    ...report.blockerVariants.map(row),
    '',
    '## Invariants',
    '',
    `- ${invariant.namespaceScopeContradiction.statement}`,
    '',
    '| Variant | Emoji golden in negative branch | Emoji golden with empty scope | Max distinct sourceId after prefilter | Cannot reach ignoreMinVerifiedNeighbors |',
    '|---|---:|---:|---:|---:|',
    ...invariant.perVariant.map(
      (item) =>
        `| ${item.variant} | ${item.emojiGoldenInNegativeBranch} | ${item.emojiGoldenWithEmptyScope} | ${item.maxDistinctSourceIds} | ${item.cannotReachIgnoreMinVerifiedNeighbors.length} |`,
    ),
    '',
    'Per-row decisions: `eval-what-if-details.jsonl`; full numbers: `eval-what-if.json`.',
    '',
  ].join('\n');
}
