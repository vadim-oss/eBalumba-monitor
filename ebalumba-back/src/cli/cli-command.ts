/** Process exit codes shared by every CLI command. */
export const CliExitCode = {
  SUCCESS: 0,
  FAILURE: 1,
  USAGE: 2,
} as const;

export type CliExitCodeValue = (typeof CliExitCode)[keyof typeof CliExitCode];

/** Output and working directory of one CLI invocation (replaced in specs). */
export interface CliIo {
  readonly cwd: string;
  stdout(line: string): void;
  stderr(line: string): void;
}

/**
 * One CLI command (Command pattern). The command's name is its key in the
 * command map of `cli.ts`; the dispatcher handles help, unknown commands and
 * exit codes, so `run` only parses its own arguments and does the work.
 */
export interface CliCommand {
  /** One line for `npm run cli -- help`. */
  describe(): string;
  /** Argument synopsis after the command name, e.g. `<dataset-dir>`. */
  usage(): string;
  /**
   * Returns the exit code. Throws `CliUsageError` for invalid arguments
   * (exit 2); any other error is reported by the dispatcher as a failure
   * (exit 1).
   */
  run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue>;
}

/** Invalid arguments: the dispatcher prints the message and the usage. */
export class CliUsageError extends Error {
  override readonly name = 'CliUsageError';
}
