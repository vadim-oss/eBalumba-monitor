import { writeFile } from 'fs/promises';
import { join } from 'path';
import {
  DEFAULT_EMBEDDING_MODEL,
  RAG_EVALUATOR_VERSION,
} from '../rag.constants';
import { evaluateLocalResolution } from '../local-resolution-core';
import { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import {
  EVAL_INPUT_LIMITATIONS,
  localResolutionQueryFromDatasetRow,
  searchVerifiedInMemory,
} from './eval-query';
import {
  DEFAULT_EVAL_SETTINGS,
  defaultEmbedQuery,
  type EvalDataset,
  type EvalSettings,
  distribution,
  loadEvalDataset,
} from './eval-dataset';
import { datasetText } from './dataset-value';
import { GoldenEvalMetrics, type TopScores } from './eval-report.metrics';

export type { EvalDetail } from './eval-report.metrics';

export const EVAL_DETAILS_FILE = 'eval-details.jsonl';

export interface EvaluateGoldenDeps {
  embedQuery?: (text: string) => Promise<number[]>;
  settings?: EvalSettings;
}

type EmbedQuery = (text: string) => Promise<number[]>;

/**
 * Offline evaluation of the local resolver on a labeled dataset: every
 * GOLDEN_HOLDOUT row is queried against the VERIFIED corpus of the same
 * dataset through the live retrieval, integrity filter and gate. Writes
 * `eval-report.json` (metrics, slices, acceptance) and `eval-details.jsonl`
 * (one line per golden row) next to the dataset; never changes the rows.
 */
export async function evaluateGolden(
  goldenDir: string,
  deps: EvaluateGoldenDeps = {},
): Promise<EvalReport> {
  const settings = deps.settings ?? DEFAULT_EVAL_SETTINGS;
  const data = await loadEvalDataset(goldenDir, 'eval', settings.defaultGate);
  const skipRetrieval = data.failReasons.length > 0;
  const metrics = new GoldenEvalMetrics(data.gate.candidateLimit);
  if (!skipRetrieval) {
    const embedQuery =
      deps.embedQuery ??
      (await defaultEmbedQuery(
        data.manifest.embeddingModel ?? DEFAULT_EMBEDDING_MODEL,
        settings.embeddingCacheDir,
      ));
    await evaluateGoldenRows(data, embedQuery, metrics);
  }
  const report = buildEvalReport(data, metrics, settings, skipRetrieval);
  await writeFile(
    join(goldenDir, 'eval-report.json'),
    JSON.stringify(report, null, 2),
    'utf8',
  );
  await writeFile(
    join(goldenDir, EVAL_DETAILS_FILE),
    metrics.details.map((detail) => `${JSON.stringify(detail)}\n`).join(''),
    'utf8',
  );
  return report;
}

async function evaluateGoldenRows(
  data: EvalDataset,
  embedQuery: EmbedQuery,
  metrics: GoldenEvalMetrics,
): Promise<void> {
  const { gate, corpusRecords, expectedVersions } = data;
  const canonicalizer = new RagTextCanonicalizer();
  for (const item of data.goldenRecords) {
    const { query, contextMatchesEmbedding } =
      localResolutionQueryFromDatasetRow(item, canonicalizer);
    if (!contextMatchesEmbedding) {
      metrics.contextDrift += 1;
    }
    const queryVec = await embedQuery(query.contextRepresentation);
    const hits = searchVerifiedInMemory({
      corpus: corpusRecords,
      embedding: queryVec,
      excludeClusterId: datasetText(item.clusterId),
      candidateLimit: gate.candidateLimit,
      sourceEmojiScopeRequired: query.sourceEmojiScopeRequired === true,
      sourceNamespace: query.sourceNamespace ?? null,
      sourceEmojiSignature: query.sourceEmojiSignature ?? '',
    });
    const decided = evaluateLocalResolution({
      query,
      hits,
      gate,
      expectedVersions,
    });
    const rawScores = hits.slice(0, gate.topK).map((hit) => hit.score);
    metrics.record(item, query, rawScores, decided);
  }
}

function similarityOf(
  scores: TopScores,
  gate: EvalReportInput['gate'],
): Record<keyof TopScores, ReturnType<typeof distribution>> {
  return {
    top1: distribution(scores.top1, gate),
    top3: distribution(scores.top3, gate),
    top5: distribution(scores.top5, gate),
  };
}

/** What the report needs from an evaluated dataset (offline or live corpus). */
export type EvalReportInput = Pick<
  EvalDataset,
  | 'manifest'
  | 'gate'
  | 'goldenCount'
  | 'verifiedCorpusCount'
  | 'reviewedGoldenCount'
  | 'embeddingCompatible'
  | 'failReasons'
>;

export type EvalReport = ReturnType<typeof buildEvalReport>;

/** The acceptance gate, and the input's fail reasons plus the gate's own. */
function evalAcceptance(
  data: EvalReportInput,
  metrics: GoldenEvalMetrics,
  precision: number | null,
) {
  const accepted = metrics.accepted;
  const reviewedGolden =
    data.reviewedGoldenCount > 0 && data.manifest.reviewed === true;
  const nonZeroCoverage = accepted > 0;
  const precisionOk = precision != null && precision >= 0.995;
  return {
    acceptance: {
      autoResolvePrecision: precisionOk,
      zeroFalseEnd: metrics.falseEnd === 0,
      goldenCount: data.goldenCount > 0,
      verifiedCorpusCount: data.verifiedCorpusCount > 0,
      reviewedGolden,
      embeddingCompatible: data.embeddingCompatible,
      nonZeroCoverage,
      passed:
        reviewedGolden &&
        data.verifiedCorpusCount > 0 &&
        data.embeddingCompatible &&
        nonZeroCoverage &&
        precisionOk &&
        metrics.falseEnd === 0,
    },
    failReasons: [
      ...data.failReasons,
      ...(nonZeroCoverage ? [] : ['acceptedCount=0']),
    ],
  };
}

/**
 * The golden evaluation report: metrics, slices, similarity before and after
 * the integrity filter, gate rejection reasons and the acceptance gate
 * (precision >= 99.5% on accepted rows, zero false END). Shared by the
 * offline dataset eval and the live-corpus eval.
 */
export function buildEvalReport(
  data: EvalReportInput,
  metrics: GoldenEvalMetrics,
  settings: EvalSettings,
  skipRetrieval: boolean,
  inputLimitations: readonly string[] = EVAL_INPUT_LIMITATIONS,
) {
  const { manifest, gate, goldenCount } = data;
  const accepted = metrics.accepted;
  const precision = accepted === 0 ? null : metrics.correct / accepted;
  const { acceptance, failReasons } = evalAcceptance(data, metrics, precision);
  return {
    messageLevelExactMatch: metrics.correct,
    goldenCount,
    verifiedCorpusCount: data.verifiedCorpusCount,
    acceptedCount: accepted,
    actionableAcceptedCount: metrics.actionableAccepted,
    nonActionableAcceptedCount: metrics.nonActionableAccepted,
    rejectedCount: skipRetrieval ? 0 : goldenCount - accepted,
    decisions: metrics.decisionCounts,
    autoResolvePrecision: precision,
    falseEndCount: metrics.falseEnd,
    nonActionable: {
      correct: metrics.nonActionableCorrect,
      classMismatch: metrics.nonActionableClassMismatch,
      missedActionableCount: metrics.missedActionable,
    },
    coverage: goldenCount === 0 ? 0 : accepted / goldenCount,
    llmFallbackRate: goldenCount === 0 ? 0 : 1 - accepted / goldenCount,
    gateRejectionReasons: metrics.gateRejectionReasons,
    integrity: metrics.integrity,
    thresholds: {
      actionable: gate.similarityThreshold,
      ignore: gate.ignoreSimilarityThreshold,
    },
    // Raw retrieval, before integrity filtering.
    similarity: similarityOf(metrics.topScores, gate),
    // After integrity filtering: the Top-K valid neighbours the consensus used.
    resolutionSimilarity: similarityOf(metrics.resolutionScores, gate),
    sliceGroups: metrics.sliceGroups,
    familySlices: metrics.familySlices,
    mismatchReasons: metrics.mismatchCounts,
    contextDriftCount: metrics.contextDrift,
    inputLimitations: [...inputLimitations],
    detailsFile: EVAL_DETAILS_FILE,
    acceptance,
    failReasons,
    codeRevision: settings.codeRevision || 'unknown',
    corpusRevision: manifest.corpusRevision ?? null,
    goldenDatasetVersion: manifest.datasetVersion,
    embeddingModel: String(manifest.embeddingModel),
    embeddingRevision: String(manifest.embeddingRevision),
    evaluatorVersion: RAG_EVALUATOR_VERSION,
    gateConfig: gate,
    vectorAutoResolveThreshold: gate.similarityThreshold,
    evaluatedAt: new Date().toISOString(),
  };
}
