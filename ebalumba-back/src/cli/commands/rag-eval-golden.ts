import { mkdir, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import { EVAL_DETAILS_FILE } from '../../rag/dataset/eval-report';
import {
  renderEvalComparisonMarkdown,
  renderEvalMarkdown,
} from '../../rag/dataset/eval-report.markdown';
import { CorpusDatasetExporter } from '../../rag/corpus/corpus-dataset-export';
import {
  CorpusGoldenEvaluator,
  type GoldenEvalResult,
} from '../../rag/corpus/corpus-golden-eval';
import type { RagRetrievalMode } from '../../rag/rag.constants';
import { withCliAppContext } from '../cli-app-context';
import { RagCorpusCliModule } from './rag-corpus-cli.module';

const GOLDEN_REPORT_JSON = 'eval-report.json';
const GOLDEN_REPORT_MARKDOWN = 'eval-report.md';
const LIVE_CORPUS = 'live PostgreSQL corpus';

/** The live corpus as the eval command uses it (replaced in specs). */
export interface LiveCorpusAccess {
  /** Scores the holdout; the code revision comes from the app's `CODE_REVISION`. */
  readonly evaluateGolden: (options: {
    retrieval: RagRetrievalMode;
  }) => Promise<GoldenEvalResult>;
  /** Writes the live dataset corpus as a labeled dataset directory. */
  readonly exportDataset: (
    dir: string,
  ) => Promise<{ rows: number; golden: number }>;
}

/** Each call opens and closes its own Nest context over the database. */
export const productionLiveCorpus: LiveCorpusAccess = {
  evaluateGolden: (options) =>
    withCliAppContext(RagCorpusCliModule, (app) =>
      app.get(CorpusGoldenEvaluator).evaluate(options),
    ),
  exportDataset: (dir) =>
    withCliAppContext(RagCorpusCliModule, (app) =>
      app.get(CorpusDatasetExporter).exportTo(dir),
    ),
};

/** One retrieval mode's golden evaluation. */
export interface GoldenModeResult {
  retrieval: RagRetrievalMode;
  result: GoldenEvalResult;
}

/**
 * Writes the report JSON, the Markdown rendering and the per-row details
 * into `outDir`, and the Markdown also to `markdownCopy` when given. With
 * several retrieval modes each mode's JSON and details go to
 * `outDir/<mode>/`, and the Markdown is one comparison of all modes.
 */
export async function writeGoldenReports(input: {
  modes: readonly GoldenModeResult[];
  outDir: string;
  markdownCopy: string | null;
}): Promise<string[]> {
  const { modes, outDir } = input;
  const command = `npm run rag:eval -- --golden --retrieval ${modes.map((mode) => mode.retrieval).join(',')}`;
  const single = modes.length === 1 ? modes[0] : undefined;
  const markdown = single
    ? renderEvalMarkdown(single.result.report, {
        corpus: LIVE_CORPUS,
        retrieval: single.retrieval,
        command,
      })
    : renderEvalComparisonMarkdown(
        modes.map((mode) => ({
          retrieval: mode.retrieval,
          report: mode.result.report,
        })),
        { corpus: LIVE_CORPUS, command },
      );
  const written: string[] = [];
  for (const mode of modes) {
    const modeDir = single ? outDir : join(outDir, mode.retrieval);
    written.push(...(await writeModeFiles(mode.result, modeDir)));
  }
  const markdownPath = join(outDir, GOLDEN_REPORT_MARKDOWN);
  await mkdir(outDir, { recursive: true });
  await writeFile(markdownPath, markdown, 'utf8');
  written.push(markdownPath);
  if (input.markdownCopy) {
    await mkdir(dirname(input.markdownCopy), { recursive: true });
    await writeFile(input.markdownCopy, markdown, 'utf8');
    written.push(input.markdownCopy);
  }
  return written;
}

async function writeModeFiles(
  result: GoldenEvalResult,
  dir: string,
): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const json = join(dir, GOLDEN_REPORT_JSON);
  const details = join(dir, EVAL_DETAILS_FILE);
  await writeFile(json, `${JSON.stringify(result.report, null, 2)}\n`, 'utf8');
  await writeFile(
    details,
    result.details.map((detail) => `${JSON.stringify(detail)}\n`).join(''),
    'utf8',
  );
  return [json, details];
}
