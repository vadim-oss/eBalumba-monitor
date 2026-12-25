import { readFile, writeFile } from 'fs/promises';
import { join, relative, resolve } from 'path';
import { BACKEND_ROOT } from '../../common/backend-root';
import {
  renderEnvReference,
  replaceEnvReference,
} from '../../common/config/env-reference';
import { parseCliArgs } from '../cli-args';
import {
  CliExitCode,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';

/** `docs/operations.md` at the repository root. */
export const DEFAULT_OPERATIONS_DOC_PATH = resolve(
  BACKEND_ROOT,
  '..',
  'docs',
  'operations.md',
);

/** `ebalumba-back/.env.example`: the description of every variable. */
const ENV_EXAMPLE_PATH = join(BACKEND_ROOT, '.env.example');

/**
 * Regenerates the environment reference table of `docs/operations.md` from
 * the Zod env schema and the `.env.example` comments. `--check` writes
 * nothing and exits 1 when the committed table differs.
 */
export class DocsEnvCommand implements CliCommand {
  describe(): string {
    return 'Writes the environment reference of docs/operations.md from the Zod env schema.';
  }

  usage(): string {
    return '[--check] [--out <file>]';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    const { values } = parseCliArgs(args, {
      options: { check: { type: 'boolean' }, out: { type: 'string' } },
    });
    const target = values.out
      ? resolve(io.cwd, values.out)
      : DEFAULT_OPERATIONS_DOC_PATH;
    const current = await readFile(target, 'utf8');
    const next = await operationsDocWithEnvReference(current);
    const shown = relative(io.cwd, target);
    if (values.check) {
      if (next === current) {
        io.stdout(`${shown}: environment reference is up to date`);
        return CliExitCode.SUCCESS;
      }
      io.stderr(
        `${shown}: environment reference is stale; run npm run docs:env`,
      );
      return CliExitCode.FAILURE;
    }
    await writeFile(target, next, 'utf8');
    io.stdout(`environment reference written to ${shown}`);
    return CliExitCode.SUCCESS;
  }
}

/** `document` with a freshly rendered environment reference. */
export async function operationsDocWithEnvReference(
  document: string,
): Promise<string> {
  const envExample = await readFile(ENV_EXAMPLE_PATH, 'utf8');
  return replaceEnvReference(document, renderEnvReference(envExample));
}
