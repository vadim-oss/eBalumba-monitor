import { resolve } from 'path';
import { AppConfig } from '../../common/config/app-config.service';
import { resolveSeedDir } from '../../database/seed/seed-files';
import {
  CorpusBootstrapService,
  CorpusValidationError,
  DEFAULT_CORPUS_DATASET_VERSION,
  LABELED_MESSAGES_FILE,
  type CorpusBootstrapReport,
} from '../../rag/corpus/corpus-bootstrap.service';
import { parseCliArgs } from '../cli-args';
import { withCliAppContext } from '../cli-app-context';
import {
  CliExitCode,
  CliUsageError,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';
import { RagCorpusCliModule } from './rag-corpus-cli.module';

export interface CorpusBootstrapArgs {
  /** `--file` resolved against the cwd; null for the configured seed file. */
  file: string | null;
  datasetVersion: string;
}

/** The file to store: `--file`, else the labeled messages of `SEED_DIR`. */
export function corpusBootstrapFile(
  args: CorpusBootstrapArgs,
  configuredSeedDir: string,
): string {
  return (
    args.file ??
    resolve(resolveSeedDir(configuredSeedDir), LABELED_MESSAGES_FILE)
  );
}

export type CorpusBootstrapRunner = (
  args: CorpusBootstrapArgs,
) => Promise<CorpusBootstrapReport>;

export function parseCorpusBootstrapArgs(
  args: readonly string[],
  cwd: string,
): CorpusBootstrapArgs {
  const { values } = parseCliArgs(args, {
    options: {
      file: { type: 'string' },
      'dataset-version': { type: 'string' },
    },
  });
  const datasetVersion =
    values['dataset-version'] ?? DEFAULT_CORPUS_DATASET_VERSION;
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(datasetVersion)) {
    throw new CliUsageError(
      '--dataset-version must be lower-case letters, digits, dots and dashes.',
    );
  }
  return {
    file: values.file ? resolve(cwd, values.file) : null,
    datasetVersion,
  };
}

const productionRunner: CorpusBootstrapRunner = (args) =>
  withCliAppContext(RagCorpusCliModule, (app) =>
    app.get(CorpusBootstrapService).bootstrap({
      file: corpusBootstrapFile(args, app.get(AppConfig).seed.dir()),
      datasetVersion: args.datasetVersion,
    }),
  );

/**
 * rag:corpus:bootstrap: stores a reviewed labeled-message file as the RAG
 * corpus (TRAIN rows VERIFIED, GOLDEN_HOLDOUT rows held out) on a database
 * the backend has migrated and seeded. No LLM. Prints the report (inserted,
 * updated, unchanged, retracted); a file with invalid rows is refused as a
 * whole with every problem listed (exit 1) and nothing is written.
 */
export class RagCorpusBootstrapCommand implements CliCommand {
  constructor(
    private readonly runner: CorpusBootstrapRunner = productionRunner,
  ) {}

  describe(): string {
    return 'Store the labeled-message file (rag/labeled-messages.jsonl of SEED_DIR) as the VERIFIED corpus and the golden holdout; idempotent, no LLM.';
  }

  usage(): string {
    return '[--file <labeled-messages.jsonl>] [--dataset-version <name>]';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    const parsed = parseCorpusBootstrapArgs(args, io.cwd);
    try {
      const report = await this.runner(parsed);
      io.stdout(JSON.stringify(report, null, 2));
      return CliExitCode.SUCCESS;
    } catch (error) {
      if (!(error instanceof CorpusValidationError)) {
        throw error;
      }
      io.stderr(
        `rag:corpus:bootstrap refused ${parsed.file ?? `${LABELED_MESSAGES_FILE} of SEED_DIR`}: ${error.problems.length} problem(s), nothing was written.`,
      );
      for (const problem of error.problems) {
        io.stderr(
          `  ${problem.line == null ? '-' : `line ${problem.line}`} ${problem.id ?? ''}: ${problem.reason}`,
        );
      }
      return CliExitCode.FAILURE;
    }
  }
}
