import {
  CliExitCode,
  CliUsageError,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from './cli-command';

export type CliCommandMap = Readonly<Record<string, CliCommand>>;

const HELP_COMMAND = 'help';
const HELP_FLAGS = new Set(['--help', '-h']);

/**
 * Dispatches `argv` (`<command> [args]`) to a command of the map.
 *
 * - `help` lists every command; `help <command>` and `<command> --help`
 *   print that command's usage (exit 0).
 * - No command or an unknown one prints the command list (exit 2).
 * - A `CliUsageError` prints the message and the command usage (exit 2);
 *   any other error prints `<command> failed: <message>` (exit 1).
 */
export async function runCli(
  argv: readonly string[],
  commands: CliCommandMap,
  io: CliIo,
): Promise<CliExitCodeValue> {
  const [name, ...args] = argv;
  if (name === undefined) {
    io.stderr(commandList(commands));
    return CliExitCode.USAGE;
  }
  if (name === HELP_COMMAND || HELP_FLAGS.has(name)) {
    return printHelp(args, commands, io);
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) {
    io.stderr(`Unknown command: ${name}`);
    io.stderr(commandList(commands));
    return CliExitCode.USAGE;
  }
  if (args.some((arg) => HELP_FLAGS.has(arg))) {
    io.stdout(commandHelp(name, command));
    return CliExitCode.SUCCESS;
  }
  try {
    return await command.run(args, io);
  } catch (error) {
    if (error instanceof CliUsageError) {
      io.stderr(error.message);
      io.stderr(usageLine(name, command));
      return CliExitCode.USAGE;
    }
    io.stderr(`${name} failed: ${failureMessage(error)}`);
    return CliExitCode.FAILURE;
  }
}

/**
 * The error's message; for errors without one (a connection refused on every
 * resolved address is an `AggregateError` with an empty message) the inner
 * messages or the error code.
 */
export function failureMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  if (error.message) {
    return error.message;
  }
  if (error instanceof AggregateError && error.errors.length > 0) {
    return [...new Set(error.errors.map(failureMessage))].join('; ');
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : error.name;
}

export function commandList(commands: CliCommandMap): string {
  const names = Object.keys(commands).sort();
  const width = Math.max(HELP_COMMAND.length, ...names.map((n) => n.length));
  const rows = names.map(
    (name) => `  ${name.padEnd(width)}  ${commands[name].describe()}`,
  );
  return [
    'Usage: npm run cli -- <command> [args]',
    '',
    'Commands:',
    ...rows,
    `  ${HELP_COMMAND.padEnd(width)}  List commands, or show one command's usage: help <command>`,
  ].join('\n');
}

function printHelp(
  args: readonly string[],
  commands: CliCommandMap,
  io: CliIo,
): CliExitCodeValue {
  const [name, ...rest] = args;
  if (name === undefined) {
    io.stdout(commandList(commands));
    return CliExitCode.SUCCESS;
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command || rest.length > 0) {
    io.stderr(
      command ? 'help takes one command name.' : `Unknown command: ${name}`,
    );
    io.stderr(commandList(commands));
    return CliExitCode.USAGE;
  }
  io.stdout(commandHelp(name, command));
  return CliExitCode.SUCCESS;
}

function commandHelp(name: string, command: CliCommand): string {
  return `${command.describe()}\n\n${usageLine(name, command)}`;
}

function usageLine(name: string, command: CliCommand): string {
  return `Usage: npm run cli -- ${[name, command.usage()].filter(Boolean).join(' ')}`;
}
