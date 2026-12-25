# cli

The one command-line entry of the backend, `cli.ts`: a map of named commands
(`CLI_COMMANDS`), each a `CliCommand` class in `commands/` with its own
argument parsing (`cli-args.ts`). `npm run cli -- help` lists them; every
command also has an npm alias script (`rag:eval`, `demo:scenario`, ...), which
`cli.spec.ts` enforces. Commands that need Nest services build a small
CLI-specific module through `withCliAppContext`, which refuses `AppModule` and
`BootstrapModule`, so a command never seeds, migrates or starts workers.
