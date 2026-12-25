import { join, resolve } from 'path';
import { parseEnvSubset } from '../../common/config/env.schema';
import type { EvalSettings } from '../../rag/dataset/eval-dataset';
import { evaluateGolden, type EvalReport } from '../../rag/dataset/eval-report';
import { evaluateWhatIf } from '../../rag/dataset/eval-what-if';
import { ragGateConfigFrom } from '../../rag/rag-gate-config';
import {
  DEFAULT_RAG_RETRIEVAL_MODE,
  RAG_RETRIEVAL_MODES,
  type RagRetrievalMode,
} from '../../rag/rag.constants';
import { parseCliArgs } from '../cli-args';
import { reportsDir } from '../report-path';
import {
  CliExitCode,
  CliUsageError,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';
import {
  productionLiveCorpus,
  writeGoldenReports,
  type GoldenModeResult,
  type LiveCorpusAccess,
} from './rag-eval-golden';

export type RagEvalMode = 'eval' | 'what-if';

/** Runs one evaluation over a resolved dataset directory. */
export type RagEvaluator = (
  datasetDir: string,
  settings: EvalSettings,
) => Promise<unknown>;

const EVALUATORS: Record<RagEvalMode, RagEvaluator> = {
  eval: (dir, settings) => evaluateGolden(dir, { settings }),
  'what-if': (dir, settings) => evaluateWhatIf(dir, { settings }),
};

const DESCRIPTIONS: Record<RagEvalMode, string> = {
  eval: 'Evaluate the local resolver: --golden scores the GOLDEN_HOLDOUT rows against the live corpus (writes eval-report.json/.md), or pass a labeled dataset directory.',
  'what-if':
    'Score alternative gate policies: --golden on an export of the live corpus, or on a labeled dataset directory (writes eval-what-if.*).',
};

/** Default output directory of the --golden runs: `rag-eval/` under the reports folder. */
export function defaultEvalOutDir(root?: string): string {
  return join(reportsDir(root), 'rag-eval');
}

interface GoldenEvalArgs {
  golden: true;
  datasetDir: null;
  /** Retrieval modes to evaluate, in the order given; several compare them. */
  retrievals: RagRetrievalMode[];
  outDir: string;
  markdown: string | null;
}

interface DatasetEvalArgs {
  golden: false;
  datasetDir: string;
  retrievals: RagRetrievalMode[];
  outDir: string;
  markdown: null;
}

/** `--golden` or one dataset directory, never both: see parseRagEvalArgs. */
export type RagEvalArgs = GoldenEvalArgs | DatasetEvalArgs;

/**
 * Exactly one target: `--golden` (the live corpus) or a dataset directory.
 * `--retrieval`, `--out` and `--markdown` need `--golden`; `--retrieval` and
 * `--markdown` exist for rag:eval only (what-if scores in memory).
 */
export function parseRagEvalArgs(
  args: readonly string[],
  mode: RagEvalMode,
  cwd: string,
  reportRoot?: string,
): RagEvalArgs {
  const { values, positionals } = parseCliArgs(args, {
    options: {
      golden: { type: 'boolean' },
      retrieval: { type: 'string' },
      out: { type: 'string' },
      markdown: { type: 'string' },
    },
    positionals: { min: 0, max: 1 },
  });
  const golden = values.golden === true;
  if (golden === (positionals.length === 1)) {
    throw new CliUsageError(
      'Pass either --golden (live corpus) or one dataset directory.',
    );
  }
  const goldenOnly = ['retrieval', 'out', 'markdown'] as const;
  const misplaced = goldenOnly.filter((name) => values[name] !== undefined);
  if (!golden && misplaced.length > 0) {
    throw new CliUsageError(`--${misplaced[0]} requires --golden.`);
  }
  const evalOnly = (['retrieval', 'markdown'] as const).filter(
    (name) => values[name] !== undefined,
  );
  if (mode === 'what-if' && evalOnly.length > 0) {
    throw new CliUsageError(`--${evalOnly[0]} is only available for rag:eval.`);
  }
  const retrievals = retrievalModes(values.retrieval);
  const outDir = values.out
    ? resolve(cwd, values.out)
    : defaultEvalOutDir(reportRoot);
  if (!golden) {
    return {
      golden,
      datasetDir: resolve(cwd, positionals[0]),
      retrievals,
      outDir,
      markdown: null,
    };
  }
  return {
    golden,
    datasetDir: null,
    retrievals,
    outDir,
    markdown:
      values.markdown === undefined ? null : resolve(cwd, values.markdown),
  };
}

/** `--retrieval vector`, `--retrieval hybrid` or a comma list such as `vector,hybrid`. */
function retrievalModes(raw: string | undefined): RagRetrievalMode[] {
  if (raw === undefined) {
    return [DEFAULT_RAG_RETRIEVAL_MODE];
  }
  const modes = raw.split(',').map((mode) => mode.trim());
  const unknown = modes.find(
    (mode) => !(RAG_RETRIEVAL_MODES as readonly string[]).includes(mode),
  );
  if (unknown !== undefined) {
    throw new CliUsageError(
      `--retrieval must be one of: ${RAG_RETRIEVAL_MODES.join(', ')} (or a comma list of them).`,
    );
  }
  return [...new Set(modes)] as RagRetrievalMode[];
}

/**
 * rag:eval and rag:eval:what-if. With `--golden`, rag:eval resolves every
 * GOLDEN_HOLDOUT experience against the live VERIFIED corpus (read-only, no
 * LLM), writes the report as JSON and Markdown and exits 1 when the
 * acceptance gate fails; rag:eval:what-if exports the live corpus as a
 * labeled dataset and scores the gate variants on it. With a dataset
 * directory both evaluate that directory offline, without a database.
 */
export class RagEvalCommand implements CliCommand {
  constructor(
    private readonly mode: RagEvalMode,
    private readonly evaluate: RagEvaluator = EVALUATORS[mode],
    private readonly settings: () => EvalSettings = () => evalSettingsFromEnv(),
    private readonly live: LiveCorpusAccess = productionLiveCorpus,
    /** Folder whose `reports/` receives the default output; the backend root unless set. */
    private readonly reportRoot?: string,
  ) {}

  describe(): string {
    return DESCRIPTIONS[this.mode];
  }

  usage(): string {
    return this.mode === 'eval'
      ? `--golden [--retrieval ${RAG_RETRIEVAL_MODES.join('|')}|${RAG_RETRIEVAL_MODES.join(',')}] [--out <dir>] [--markdown <file>] | <dataset-dir>`
      : '--golden [--out <dir>] | <dataset-dir>';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    const parsed = parseRagEvalArgs(args, this.mode, io.cwd, this.reportRoot);
    if (!parsed.golden) {
      const report = await this.evaluate(parsed.datasetDir, this.settings());
      io.stdout(JSON.stringify(report, null, 2));
      return CliExitCode.SUCCESS;
    }
    return this.mode === 'eval'
      ? this.runGolden(parsed, io)
      : this.runWhatIfGolden(parsed, io);
  }

  private async runGolden(
    args: GoldenEvalArgs,
    io: CliIo,
  ): Promise<CliExitCodeValue> {
    const modes: GoldenModeResult[] = [];
    for (const retrieval of args.retrievals) {
      modes.push({
        retrieval,
        result: await this.live.evaluateGolden({ retrieval }),
      });
    }
    const written = await writeGoldenReports({
      modes,
      outDir: args.outDir,
      markdownCopy: args.markdown,
    });
    const summaries = modes.map((mode) => goldenSummary(mode.result.report));
    io.stdout(
      JSON.stringify(
        modes.length === 1
          ? { ...summaries[0], written }
          : {
              retrieval: Object.fromEntries(
                modes.map((mode, index) => [mode.retrieval, summaries[index]]),
              ),
              written,
            },
      ),
    );
    const failed = modes.filter(
      (mode) => !mode.result.report.acceptance.passed,
    );
    for (const mode of failed) {
      const { report } = mode.result;
      io.stderr(
        `rag:eval: acceptance gate FAIL${modes.length > 1 ? ` (retrieval ${mode.retrieval})` : ''} (${[...report.failReasons, ...failedCriteria(report.acceptance)].join(', ')}).`,
      );
    }
    return failed.length > 0 ? CliExitCode.FAILURE : CliExitCode.SUCCESS;
  }

  private async runWhatIfGolden(
    args: GoldenEvalArgs,
    io: CliIo,
  ): Promise<CliExitCodeValue> {
    const datasetDir = join(args.outDir, 'live-corpus');
    const exported = await this.live.exportDataset(datasetDir);
    io.stderr(
      `rag:eval:what-if: exported ${exported.rows} rows (${exported.golden} golden) to ${datasetDir}.`,
    );
    const report = await this.evaluate(datasetDir, this.settings());
    io.stdout(JSON.stringify(report, null, 2));
    return CliExitCode.SUCCESS;
  }
}

function failedCriteria(acceptance: Record<string, boolean>): string[] {
  return Object.entries(acceptance)
    .filter(([name, ok]) => name !== 'passed' && !ok)
    .map(([name]) => name);
}

/**
 * Gate (used when the dataset pins none), embedding cache and code revision
 * from the environment, so an eval scores the gate the backend would run.
 */
export function evalSettingsFromEnv(
  source?: Readonly<Record<string, string | undefined>>,
): EvalSettings {
  const env = parseEnvSubset(
    [
      'RAG_AUTO_RESOLVE_THRESHOLD',
      'RAG_MIN_VERIFIED_NEIGHBORS',
      'RAG_MIN_SKELETON_AGREEMENT',
      'RAG_TOP_K',
      'RAG_AUTO_IGNORE_THRESHOLD',
      'RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS',
      'RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT',
      'AI_EMBEDDING_CACHE_DIR',
      'CODE_REVISION',
    ],
    source,
  );
  return {
    defaultGate: ragGateConfigFrom({
      similarityThreshold: env.RAG_AUTO_RESOLVE_THRESHOLD,
      minVerifiedNeighbors: env.RAG_MIN_VERIFIED_NEIGHBORS,
      minSkeletonAgreement: env.RAG_MIN_SKELETON_AGREEMENT,
      topK: env.RAG_TOP_K,
      ignoreSimilarityThreshold: env.RAG_AUTO_IGNORE_THRESHOLD,
      ignoreMinVerifiedNeighbors: env.RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
      ignoreMinClassAgreement: env.RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
    }),
    embeddingCacheDir: env.AI_EMBEDDING_CACHE_DIR,
    codeRevision: env.CODE_REVISION || 'unknown',
  };
}

function goldenSummary(report: EvalReport) {
  return {
    acceptance: report.acceptance.passed ? 'PASS' : 'FAIL',
    goldenCount: report.goldenCount,
    verifiedCorpusCount: report.verifiedCorpusCount,
    acceptedCount: report.acceptedCount,
    autoResolvePrecision: report.autoResolvePrecision,
    exactMatch: report.messageLevelExactMatch,
    falseEndCount: report.falseEndCount,
    missedActionableCount: report.nonActionable.missedActionableCount,
  };
}
