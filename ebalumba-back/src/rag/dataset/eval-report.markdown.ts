import type { EvalReport } from './eval-report';

/** Context of a report that is not in the report itself. */
export interface EvalMarkdownContext {
  /** What was evaluated against, e.g. "live PostgreSQL corpus". */
  corpus: string;
  /** Retrieval mode the neighbours came from. */
  retrieval: string;
  /** Command that reproduces the report. */
  command: string;
}

type Distribution = EvalReport['similarity']['top1'];

/**
 * Markdown rendering of a golden evaluation report: headline numbers, the
 * acceptance gate with PASS/FAIL per criterion, decisions, similarity before
 * and after the integrity filter, slices and gate rejection reasons. Pure:
 * the same report renders the same text.
 */
export function renderEvalMarkdown(
  report: EvalReport,
  context: EvalMarkdownContext,
): string {
  return [
    '# RAG golden evaluation',
    '',
    `Evaluated ${report.goldenCount} GOLDEN_HOLDOUT messages against the ${context.corpus} (${report.verifiedCorpusCount} VERIFIED experiences), retrieval \`${context.retrieval}\`, no LLM. Reproduce with \`${context.command}\`.`,
    '',
    ...reportSections(report, context.retrieval),
  ].join('\n');
}

/** One retrieval mode's report inside a comparison. */
export interface RetrievalModeReport {
  retrieval: string;
  report: EvalReport;
}

/**
 * Markdown of the same golden set evaluated under several retrieval modes:
 * a side-by-side table of the headline numbers, then every mode's full
 * report one heading level down. Pure.
 */
export function renderEvalComparisonMarkdown(
  modes: readonly RetrievalModeReport[],
  context: Omit<EvalMarkdownContext, 'retrieval'>,
): string {
  const first = modes[0]?.report;
  const names = modes.map((mode) => `\`${mode.retrieval}\``).join(' and ');
  return [
    '# RAG golden evaluation',
    '',
    `Evaluated ${first?.goldenCount ?? 0} GOLDEN_HOLDOUT messages against the ${context.corpus} (${first?.verifiedCorpusCount ?? 0} VERIFIED experiences) with retrieval ${names}, no LLM. Reproduce with \`${context.command}\`.`,
    '',
    ...comparisonTable(modes),
    ...modes.flatMap((mode) => [
      `## Retrieval \`${mode.retrieval}\``,
      '',
      ...reportSections(mode.report, mode.retrieval).map((line) =>
        line.startsWith('#') ? `#${line}` : line,
      ),
    ]),
  ].join('\n');
}

function comparisonTable(modes: readonly RetrievalModeReport[]): string[] {
  const row = (label: string, value: (report: EvalReport) => string) =>
    `| ${label} | ${modes.map((mode) => value(mode.report)).join(' | ')} |`;
  return [
    '## Retrieval comparison',
    '',
    `| Metric | ${modes.map((mode) => `\`${mode.retrieval}\``).join(' | ')} |`,
    `|---|${modes.map(() => '---:').join('|')}|`,
    row('Acceptance gate', (report) =>
      report.acceptance.passed ? 'PASS' : 'FAIL',
    ),
    row(
      'Accepted by the gate (coverage)',
      (report) => `${report.acceptedCount} (${percent(report.coverage)})`,
    ),
    row('Precision on accepted', (report) =>
      percent(report.autoResolvePrecision),
    ),
    row(
      'Exact-match accuracy over all golden',
      (report) => `${report.messageLevelExactMatch} / ${report.goldenCount}`,
    ),
    row('False END', (report) => String(report.falseEndCount)),
    row('Missed actionable', (report) =>
      String(report.nonActionable.missedActionableCount),
    ),
    row(
      'Sent on to the LLM',
      (report) =>
        `${report.rejectedCount} (${percent(report.llmFallbackRate)})`,
    ),
    row('Median top-1 cosine similarity (raw)', (report) =>
      num(report.similarity.top1.median),
    ),
    '',
    'The gate thresholds are cosine-similarity thresholds in every mode: hybrid retrieval only changes which VERIFIED rows fill the candidate window and their order (reciprocal rank fusion, k = 60, of the cosine and `pg_trgm` rankings); each neighbour still reaches the gate with its cosine similarity.',
    '',
  ];
}

/** Every section of one report, with `##` headings. */
function reportSections(report: EvalReport, retrieval: string): string[] {
  return [
    ...headline(report),
    ...acceptance(report),
    ...decisions(report),
    ...similarity(report),
    ...sliceSection(report),
    ...rejections(report),
    ...configuration(report, retrieval),
  ];
}

function headline(report: EvalReport): string[] {
  const exactRate =
    report.goldenCount === 0
      ? null
      : report.messageLevelExactMatch / report.goldenCount;
  return [
    '## Headline',
    '',
    '| Metric | Value |',
    '|---|---:|',
    `| Golden messages | ${report.goldenCount} |`,
    `| Accepted by the gate (coverage) | ${report.acceptedCount} (${percent(report.coverage)}) |`,
    `| Precision on accepted | ${percent(report.autoResolvePrecision)} |`,
    `| Exact-match accuracy over all golden | ${report.messageLevelExactMatch} / ${report.goldenCount} (${percent(exactRate)}) |`,
    `| False END | ${report.falseEndCount} |`,
    `| Missed actionable (accepted as non-actionable) | ${report.nonActionable.missedActionableCount} |`,
    `| Sent on to the LLM (rejected by the gate) | ${report.rejectedCount} (${percent(report.llmFallbackRate)}) |`,
    '',
  ];
}

function acceptance(report: EvalReport): string[] {
  const gate = report.acceptance;
  const row = (name: string, ok: boolean, detail: string) =>
    `| ${name} | ${ok ? 'PASS' : 'FAIL'} | ${detail} |`;
  return [
    `## Acceptance gate: ${gate.passed ? 'PASS' : 'FAIL'}`,
    '',
    '| Criterion | Result | Value |',
    '|---|---|---|',
    row(
      'Precision on accepted >= 99.5%',
      gate.autoResolvePrecision,
      percent(report.autoResolvePrecision),
    ),
    row('Zero false END', gate.zeroFalseEnd, String(report.falseEndCount)),
    row(
      'Non-zero coverage',
      gate.nonZeroCoverage,
      `${report.acceptedCount} accepted`,
    ),
    row(
      'Reviewed golden set',
      gate.reviewedGolden,
      `${report.goldenCount} rows`,
    ),
    row(
      'VERIFIED corpus present',
      gate.verifiedCorpusCount,
      `${report.verifiedCorpusCount} rows`,
    ),
    row(
      'Compatible embeddings',
      gate.embeddingCompatible,
      report.embeddingModel,
    ),
    '',
    ...(report.failReasons.length > 0
      ? [`Fail reasons: ${report.failReasons.join(', ')}.`, '']
      : []),
  ];
}

function decisions(report: EvalReport): string[] {
  return [
    '## Gate decisions',
    '',
    '| Decision | Count |',
    '|---|---:|',
    ...Object.entries(report.decisions)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([decision, count]) => `| ${decision} | ${count} |`),
    '',
    `Accepted actionable ${report.actionableAcceptedCount}, accepted non-actionable ${report.nonActionableAcceptedCount} (correct ${report.nonActionable.correct}, class mismatch ${report.nonActionable.classMismatch}).`,
    '',
    ...countTable(
      'Claim mismatches of accepted actionable rows',
      'Reason',
      report.mismatchReasons,
    ),
  ];
}

function similarity(report: EvalReport): string[] {
  const line = (label: string, value: Distribution) =>
    `| ${label} | ${value.count} | ${num(value.min)} | ${num(value.median)} | ${num(value.p90)} | ${num(value.max)} | ${value.atOrAboveActionableThreshold} |`;
  const table = (scores: EvalReport['similarity']) => [
    '| Neighbour | Queries | Min | Median | P90 | Max | >= threshold |',
    '|---|---:|---:|---:|---:|---:|---:|',
    line('top-1', scores.top1),
    line('top-3', scores.top3),
    line('top-5', scores.top5),
  ];
  const integrity = report.integrity;
  return [
    '## Top-k similarity',
    '',
    `Actionable threshold ${report.thresholds.actionable}, ignore threshold ${report.thresholds.ignore}.`,
    '',
    'Before integrity filtering (raw retrieval):',
    '',
    ...table(report.similarity),
    '',
    'After integrity filtering (the neighbours that voted):',
    '',
    ...table(report.resolutionSimilarity),
    '',
    `Integrity filter: ${integrity.neighboursFiltered} of ${integrity.neighboursChecked} neighbours removed in ${integrity.queriesWithFilteredNeighbours} queries (candidate window ${integrity.candidateLimit}, exhausted ${integrity.windowExhaustedCount} times).`,
    '',
  ];
}

function sliceSection(report: EvalReport): string[] {
  const groups = report.sliceGroups;
  const lines = ['## Slices', ''];
  lines.push(
    'A row counts once per distinct value of its reference claims; rows without claims are `NONE`. Exact = correct decision with exactly matching claims.',
    '',
    '| Dimension | Value | Golden | Accepted | Exact |',
    '|---|---|---:|---:|---:|',
  );
  for (const [dimension, values] of Object.entries(groups)) {
    const entries = Object.entries(values).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    for (const [value, stats] of entries) {
      lines.push(
        `| ${dimension} | ${value} | ${stats.total} | ${stats.accepted} | ${stats.exact} |`,
      );
    }
  }
  lines.push('', ...nicknameFamily(report.familySlices), '');
  return lines;
}

/** The nickname family: its one threat, its three negatives, its unknown term. */
function nicknameFamily(family: EvalReport['familySlices']): string[] {
  const ratio = (count: number, total: number) => `${count}/${total}`;
  return [
    'Nickname family ("the Beast"):',
    '',
    '| Role | Measure | Value |',
    '|---|---|---:|',
    `| positive | recall (LLM fallback) | ${ratio(family.positiveRecall.exact, family.positiveRecall.total)} (${family.positiveRecall.llmFallback}) |`,
    `| weather | false positives | ${ratio(family.weatherFalsePositive.count, family.weatherFalsePositive.total)} |`,
    `| advertisement | false positives | ${ratio(family.advertisementFalsePositive.count, family.advertisementFalsePositive.total)} |`,
    `| weather_infra | false positives | ${ratio(family.weatherInfraFalsePositive.count, family.weatherInfraFalsePositive.total)} |`,
    `| all four | unknown-term spans exact | ${ratio(family.unknownTermAccuracy.exact, family.unknownTermAccuracy.total)} |`,
  ];
}

function rejections(report: EvalReport): string[] {
  return countTable(
    'Gate rejection reasons',
    'Reason',
    report.gateRejectionReasons,
  );
}

function configuration(report: EvalReport, retrieval: string): string[] {
  const gate = report.gateConfig;
  return [
    '## Configuration',
    '',
    `- Gate: similarity >= ${gate.similarityThreshold}, at least ${gate.minVerifiedNeighbors} agreeing VERIFIED neighbours, skeleton agreement ${gate.minSkeletonAgreement}, top-k ${gate.topK}, candidate window ${gate.candidateLimit}; non-actionable: similarity >= ${gate.ignoreSimilarityThreshold}, ${gate.ignoreMinVerifiedNeighbors} neighbours from distinct sources.`,
    `- Embeddings: \`${report.embeddingModel}\` (${report.embeddingRevision}); retrieval \`${retrieval}\`.`,
    `- Evaluator version ${report.evaluatorVersion}, corpus revision ${report.corpusRevision ?? 'n/a'}, dataset \`${report.goldenDatasetVersion}\`, code revision \`${report.codeRevision}\`.`,
    `- Evaluation inputs: ${report.inputLimitations.join('; ')}.`,
    '',
  ];
}

function countTable(
  title: string,
  label: string,
  counts: Record<string, number>,
): string[] {
  const entries = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .sort(([left, a], [right, b]) => b - a || left.localeCompare(right));
  if (entries.length === 0) {
    return [`## ${title}`, '', 'None.', ''];
  }
  return [
    `## ${title}`,
    '',
    `| ${label} | Count |`,
    '|---|---:|',
    ...entries.map(([key, count]) => `| ${key} | ${count} |`),
    '',
  ];
}

function percent(value: number | null): string {
  return value == null ? 'n/a' : `${(value * 100).toFixed(1)}%`;
}

function num(value: number | null): string {
  return value == null ? '-' : value.toFixed(4);
}
