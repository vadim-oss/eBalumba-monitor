# Contributing

The conventions below are the ones the build enforces; a change that breaks
one fails lint, a spec or the audit. Architecture and the reasons behind it
are in [docs/](docs/architecture.md).

## Before you push

In `ebalumba-back/`:

```bash
npm run lint         # ESLint (with --fix) and Prettier; must report 0 problems
npm run typecheck    # tsc over sources, specs and tools
npm run build
npm test             # no .env, database or network needed
```

At the repository root: `node tools/audit-banned-terms.mjs` (exit 0, no hits)
and `node tools/check-markdown-links.mjs`.
In `ebalumba-front/`: `flutter analyze`, `flutter test` and
`dart format --output=none --set-exit-if-changed lib test`.

Database and provider suites are opt-in; see [docs/testing.md](docs/testing.md).
CI runs all of the above (with `lint:check` and `format:check`, which never
rewrite files) plus the database, end-to-end and Docker stack jobs; see
[continuous integration](docs/testing.md#continuous-integration).

## Language and text

- Everything in the repository is English: code, comments, specs, seeds,
  docs, client strings (Flutter UI text lives in `lib/l10n/app_en.arb`).
- The world is the fictional country of Arcadia; names, places and
  examples come from the seeds. `tools/audit-banned-terms.mjs` fails on
  letters outside the Latin and Greek scripts, work-in-progress markers,
  words that narrate code history, container-internal ports outside a
  compose port mapping, and a hashed list of names that must not appear
  (`tools/audit-banned-terms.digests.json`). A hit names the rule by its
  digest; to add a name, run
  `node tools/audit-banned-terms.mjs --digest "<term>" [--prefix | --case]`
  (`--prefix` also matches longer words, `--case` only the exact case) and
  append the printed entry to the list.
- Comments describe what the code does now and why it is built that way,
  never how it used to be.
- Line endings are LF (`.gitattributes`, Prettier `endOfLine: lf`).

## Backend code

### Module boundaries

- Each module folder documents its responsibility and boundaries in a doc
  comment on its module class (or a `README.md` where there is none).
- `src/module-boundaries.spec.ts` enforces: only `CommonModule` and
  `CacheModule` are global; no provider is declared in two modules; no
  `forwardRef` (no import cycles); `RagModule` never reaches
  `ProcessingModule`; the corpus CLI module never reaches `ProcessingModule`
  or `AiModule`.
- A module exports only what its consumers use; a consumer imports the
  module instead of declaring the provider again.
- Feature services do not start work in `onModuleInit` or
  `onApplicationBootstrap`. Startup belongs to `BootstrapModule`: add a
  bootstrap phase, or implement `BackgroundWorker` and list the service in
  `ORDERED_WORKERS` (`src/common/bootstrap/bootstrap.module.ts`).

### Types and validation

- TypeScript `strict`. `@typescript-eslint/no-explicit-any` is an error, as
  are `no-unsafe-*` and `no-floating-promises`. There are no
  `eslint-disable` comments in the backend; fix the code instead.
- For a generic call whose result type comes from context (TypeORM
  `query`, ...), pass the type argument (`query<Row[]>(...)`) instead of
  casting the result.
- Limits (ESLint): `max-params` 7, `complexity` 15, 80 lines per function,
  400 lines per file outside specs (all errors; lint runs with
  `--max-warnings 0`).
- Zod at every boundary where data enters from outside the type system: the
  environment (`env.schema.ts`), seed files and the labeled corpus, LLM
  answers (prompt response schemas, `ResolvedClaimSchema`), agent tool inputs,
  the official alert webhook body. HTTP request bodies and queries use
  `class-validator` DTOs with Swagger decorators.
- Every endpoint documents itself completely: `@ApiOperation` with a
  one-sentence summary, a response DTO class, `ApiErrorResponses` for its
  4xx answers, and `@ApiProperty` with a description and an Arcadia example
  on every DTO property (`enumName` on enums; shared ids in
  `src/common/swagger/api-examples.ts`). A new tag gets its description in
  `SWAGGER_TAG_DESCRIPTIONS`. `swagger-completeness.spec.ts` enforces this.
- Keep rule-like logic as data where it grows: `src/common/rule-table.ts`
  (first matching rule wins) with one spec case per rule through
  `describeRuleTable`.

### Configuration

- `process.env` is read only in `src/common/config/` (and
  `test/jest.setup-env.ts`); ESLint rejects it anywhere else.
- To add a variable: define it in `envObjectSchema`
  (`src/common/config/env.schema.ts`) with its default, map it in
  `configuration.ts` and `AppConfig`, add it to `ebalumba-back/.env.example`
  with a one-line `#` comment directly above and the default as value
  (secrets empty), then run `npm run docs:env`. Specs fail until all of that
  is done: `configuration.spec.ts` when `configuration.ts` does not read the
  variable, `env.schema.spec.ts` when `.env.example` lacks it or differs from
  the default, and `docs-env.command.spec.ts` when the environment reference
  is stale. If compose should pass it from the root `.env`, add it to the
  backend `environment` and the root `.env.example`
  (`compose-rag-config.spec.ts` checks that a `${VAR:-default}` fallback
  equals the schema default unless it is a listed compose override).

### Tests

- Every spec runs on plain Node with `npm test`: no network, no database, no
  API key. A suite that needs one of them is declared with
  `describeWhen(enabled, SKIP_REASONS.x)` and gets a runner script; raw
  `describe.skip` / `it.skip` / `xit` fail `describe-when.spec.ts`.
- LLM and agent behaviour is specified with `ScriptedChatModel`
  (`src/ai/testing/scripted-chat-model.ts`): a LangChain chat model that
  returns scripted answers and tool calls. No spec calls a real provider.
- Pipeline specs use the real seeds where it matters
  (`seededLocationAliasIndex()`) and build graphs with
  `threatGraphFromParts`.
- PostgreSQL specs are `*.pg.integration.spec.ts` with exactly one
  `const SCHEMA` or `const DATABASE = 'it_...'`, created and dropped through
  `test/pg-integration-schema.ts`.

### Prompts

- A prompt is a `PromptDefinition` with an id, a version and a response
  schema version (`src/ai/prompts/`).
- Changing the prompt text means bumping its version; changing the response
  schema means bumping the schema version as well. Both are part of the cache
  key, the batch key, the call log and the trace metadata.
- The regression specs pin the rules word for word and the version
  (`claim-linking.prompt.regression.spec.ts`,
  `ambiguity-resolution.prompt.spec.ts`); update the pins in the same change.
- Raw message text goes only into the human message, never into the system
  prompt.

### Database migrations

- The schema is owned by the migrations in `src/database/migrations/`;
  `synchronize` is never used outside the isolated pg spec schemas.
- Any entity change needs a migration: run
  `npm run migration:generate -- src/database/migrations/<Name>` against a
  database at the latest migration, review the SQL, and append the class to
  `DATABASE_MIGRATIONS` (`src/database/database-migrations.ts`). This includes
  constants used as column defaults, such as the RAG version stamps in
  `src/rag/rag.constants.ts`.
- Never edit a migration that has been released; add a new one.
- `src/database/migrations.pg.integration.spec.ts` fails when the entities
  and the migrated schema differ or a migration does not revert.

### Generated files

Regenerate and commit these in the same change as their source:

| Source changed | Run | Output |
|---|---|---|
| `tools/world/` (Arcadia generator) | `npm run seeds:generate` | `seeds/regions.geo.json`, client map assets |
| understanding graph nodes or edges | `npm run graph:diagram`, then copy its Mermaid block into the root `README.md` | `docs/understanding-graph.md`, the README diagram |
| env schema or `.env.example` comments | `npm run docs:env` | the env table in `docs/operations.md` |
| RAG gate, retrieval, canonicalisation or the labeled corpus | `npm run rag:eval -- --golden --retrieval vector,hybrid --markdown ../docs/eval/latest.md` (against a database the backend has migrated and seeded) | `docs/eval/latest.md` |

A spec fails when the first three are stale. Seed files are cross-checked by
`seed-dir.consistency.spec.ts`; the split of a new labeled corpus row is
computed by `expectedCorpusSplits` (`src/rag/corpus/corpus-split.ts`), never
chosen by hand. `seeds/README.md` documents every seed file and must list
new ones.

## Client code

- `flutter analyze` runs `flutter_lints` plus `prefer_const_constructors`,
  `avoid_print`, `require_trailing_commas` and `directives_ordering`.
- UI strings go into `lib/l10n/app_en.arb`; `flutter gen-l10n` (also run by
  `flutter pub get`) regenerates `lib/l10n/app_localizations*.dart`, which are
  committed.
- Test doubles are named by what they do (`_Stub*`, `_Scripted*`,
  `_Silent*`); widget tests need no backend.
