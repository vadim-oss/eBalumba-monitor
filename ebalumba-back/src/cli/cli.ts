import 'reflect-metadata';
import { loadEnvFileIfPresent } from '../common/config/load-env-file';
import type { CliIo } from './cli-command';
import { runCli, type CliCommandMap } from './cli-dispatcher';
import { DemoScenarioCommand } from './commands/demo-scenario.command';
import { DocsEnvCommand } from './commands/docs-env.command';
import { GraphDiagramCommand } from './commands/graph-diagram.command';
import { RagCorpusBootstrapCommand } from './commands/rag-corpus-bootstrap.command';
import { RagCorpusRevalidateCommand } from './commands/rag-corpus-revalidate.command';
import { RagEvalCommand } from './commands/rag-eval.command';
import { RagShadowReplayCommand } from './commands/rag-shadow-replay.command';
import { TelegramLoginCommand } from './commands/telegram-login.command';

/**
 * Every backend CLI command, by name. `npm run cli -- <name> [args]` runs one
 * (`npm run cli -- help` lists them); the named npm scripts in package.json
 * (`rag:eval`, `rag:shadow:replay`, ...) are aliases of this entry.
 *
 * To add a command: implement `CliCommand` in `commands/<name>.command.ts`,
 * add it here, and add an npm script alias `ts-node src/cli/cli.ts <name>`.
 * Commands that need Nest use `withCliAppContext` with a CLI-specific module.
 */
export const CLI_COMMANDS: CliCommandMap = {
  'rag:eval': new RagEvalCommand('eval'),
  'rag:eval:what-if': new RagEvalCommand('what-if'),
  'rag:corpus:bootstrap': new RagCorpusBootstrapCommand(),
  'rag:corpus:revalidate': new RagCorpusRevalidateCommand(),
  'rag:shadow:replay': new RagShadowReplayCommand(),
  'telegram:login': new TelegramLoginCommand(),
  'graph:diagram': new GraphDiagramCommand(),
  'demo:scenario': new DemoScenarioCommand(),
  'docs:env': new DocsEnvCommand(),
};

const processIo: CliIo = {
  cwd: process.cwd(),
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

if (require.main === module) {
  Promise.resolve()
    .then(() => {
      loadEnvFileIfPresent();
      return runCli(process.argv.slice(2), CLI_COMMANDS, processIo);
    })
    .then(
      (code) => {
        process.exitCode = code;
      },
      (error: unknown) => {
        processIo.stderr(
          `cli failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exitCode = 1;
      },
    );
}
