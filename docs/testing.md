# Testing

All commands run in `ebalumba-back/` unless stated. A plain `npm test` needs
nothing but Node 22 and `npm ci`: no `.env`, no database, no network, no API
key. Everything that needs more is an opt-in suite with its own runner.

## Suites

| Command | Runs | Needs |
|---|---|---|
| `npm test` | Every `*.spec.ts` under `src/` and `tools/` (Jest + ts-jest) | Nothing |
| `npm run test:pg-integration` | `*.pg.integration.spec.ts` against a real PostgreSQL | `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`; extensions `postgis`, `vector`, `pg_trgm`; a user allowed to create databases |
| `npm run test:e2e` | `test/*.e2e-spec.ts`: the whole application in-process, including the demo scenario | PostgreSQL as above plus `REDIS_HOST`, `REDIS_PORT` |
| `npm run test:integration` | `*.gemini.integration.spec.ts`: the provider specs that call Gemini | `AI_GEMINI_API_KEY` (optional `AI_MODEL`) |
| `npm run test:live-eval` | `*.eval.spec.ts`: a small live evaluation against Gemini | `AI_GEMINI_API_KEY` (optional `AI_MODEL`) |
| `npm run test:embedding-integration` | Smoke test of the real local embedding model (`scripts/run-embedding-integration-smoke.ts`) | Network on the first run (downloads `Xenova/multilingual-e5-small`); optional `AI_EMBEDDING_CACHE_DIR` |

Each Jest runner in `scripts/run-*.cjs` sets the suite's switch for its own
child process only (`POSTGRES_INTEGRATION_TEST`, `E2E_DB`,
`AI_GEMINI_INTEGRATION_TEST`, `AI_LIVE_EVAL_ENABLED`), so a later `npm test`
stays offline; the embedding smoke is a script outside Jest and needs no
switch. The two Gemini runners exit 1 before Jest starts when
`AI_GEMINI_API_KEY` is not set, instead of skipping every suite and passing.
Connection variables and keys come from the shell; the runners never read a
`.env` file.

### Against the compose database

The compose stack publishes PostgreSQL on 5433 and Redis on 6380:

```bash
docker compose up -d postgres redis          # from the repository root
cd ebalumba-back
export POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5433 \
  POSTGRES_USER=ebalumba POSTGRES_PASSWORD=ebalumba POSTGRES_DB=ebalumba \
  REDIS_HOST=127.0.0.1 REDIS_PORT=6380
npm run test:pg-integration
npm run test:e2e
```

Use `127.0.0.1` rather than `localhost` where `localhost` resolves to IPv6
first and the Docker port forward does not answer on it.

### How the database suites isolate themselves

- Each pg spec declares exactly one `const SCHEMA = 'it_...'` or
  `const DATABASE = 'it_...'` and creates and drops it only through
  `test/pg-integration-schema.ts`. Specs that work in a schema build their
  tables with TypeORM `synchronize()` there; the migration drift spec
  (`src/database/migrations.pg.integration.spec.ts`) works in its own
  database because the migrations install database-wide extensions.
- Before Jest starts, `run-pg-integration-tests.cjs` checks every spec for
  that declaration, refuses extension DDL and imports of `AppModule`,
  `DatabaseModule` or `SeedModule`, prints the resolved connection (never the
  password) and verifies the required extensions in a read-only transaction.
- The demo scenario e2e spec creates the database `it_demo_scenario`, boots
  `AppModule` against it (migrations, seeds, the labeled RAG corpus, workers),
  runs every scenario step over HTTP and SSE with AI off, checks the
  `/insights/pipeline` counts and drops the database. It replaces the
  embedding model with deterministic bag-of-words vectors
  (`src/ai/testing/bag-of-words-embedding.ts`), because Jest cannot load the
  ESM model runtime; `npm run demo:scenario` against a running stack covers
  the real model.

## Skips explain themselves

Opt-in suites are declared with `describeWhen(enabled, SKIP_REASONS.x)`
(`src/common/testing/describe-when.ts`). With the gate closed the suite shows
up as one skipped test whose title names the variables that open it, so a
`npm test` report lists exactly which gated suites did not run and why.
`describe-when.spec.ts` fails on any raw `describe.skip`, `it.skip` or `xit`.

## Test doubles and fixtures

| Helper | Use |
|---|---|
| `src/ai/testing/scripted-chat-model.ts` | `ScriptedChatModel`, a LangChain `BaseChatModel` that replays scripted answers and tool calls (`toolCallReply`, `structuredToolReply`) and records what it was sent; drives the claim linker and the ambiguity agent without a provider |
| `src/ai/testing/trace-capture.ts` | `TraceCapture`, a callback handler that records LangChain runs, to assert run names, tags and metadata |
| `src/geo/testing/seeded-location-alias-index.fixture.ts` | The alias index built from the real `seeds/` files |
| `src/processing/testing/threat-graph.fixture.ts` | `threatGraphFromParts({...})`: a real understanding graph over chosen node implementations |
| `src/processing/testing/*.fixture.ts` | Config, repository and Local RAG stand-ins for pipeline specs |
| `src/rag/testing/rag-experience-repositories.fixture.ts` | The RAG repositories over a pg integration `DataSource` |
| `src/common/testing/describe-rule-table.ts` | Runs one case per rule of a rule table and fails when a rule has no case |

`test/jest.setup-env.ts` gives every Jest run baseline variables
(`NODE_ENV=test`, `PORT`, placeholder PostgreSQL credentials; shell values
win) and forces LangSmith tracing off, so no spec sends a trace.

## Structural specs

Some specs check the codebase rather than behaviour:

| Spec | Fails when |
|---|---|
| `src/module-boundaries.spec.ts` | a module becomes global, a provider is declared twice, an import cycle appears, or RAG / the corpus CLI reaches processing or AI |
| `src/database/database-entities.spec.ts`, `database-migrations.spec.ts` | an entity or a migration file is not registered |
| `src/database/migrations.pg.integration.spec.ts` | the entities and the migrated schema differ, or a migration does not revert cleanly |
| `src/common/config/env.schema.spec.ts` | `.env.example` (backend or root) or the compose backend environment does not match the env schema, or a secret has a value in an example |
| `src/cli/commands/docs-env.command.spec.ts` | the environment reference in [operations.md](operations.md#environment-reference) is stale |
| `src/cli/commands/graph-diagram.command.spec.ts` | [understanding-graph.md](understanding-graph.md) differs from the compiled graph, or the copy of the diagram in the root README differs from it |
| `src/common/swagger/swagger-completeness.spec.ts` | the OpenAPI document of all controllers has an operation without a one-sentence summary, a tag, a named response schema or (for validated input) a 400 answer; a tag without a description; a parameter or schema property without a description or example; an inline enum without `enumName`; or an object schema without properties |
| `src/cli/cli.spec.ts` | a CLI command has no npm alias, or an alias points nowhere |
| `src/database/seed/seed-dir.consistency.spec.ts` | a seed file is invalid, references an unknown code, or the labeled corpus split was edited by hand |
| `tools/generate-world.spec.ts` | the committed world files differ from a fresh generation |
| prompt regression specs in `src/ai/prompts/` | a prompt's rule text or version changes without the pins |

## Static checks

```bash
npm run lint          # ESLint with --fix; must end with 0 problems
npm run lint:check    # the same rules without fixing, warnings fail (CI)
npm run format:check  # Prettier check (CI)
npm run typecheck     # tsc --noEmit over src, specs and tools
npm run build
node ../tools/audit-banned-terms.mjs   # from ebalumba-back; or `node tools/audit-banned-terms.mjs` at the root
node ../tools/check-markdown-links.mjs # every relative link and #anchor in the repository Markdown resolves
```

## Client

In `ebalumba-front/`:

```bash
flutter pub get
flutter analyze
flutter test
dart format --output=none --set-exit-if-changed lib test
```

Widget tests stub the API, geo repository, SSE and notifications; no test
needs a running backend.

## Continuous integration

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs on every push
to `main` and every pull request (read-only token; a newer push to the same
branch cancels the run in progress). It has five independent jobs on
`ubuntu-24.04`; none depends on another, so they run in parallel. Within a
job the steps run in the order listed, with the commands documented above:

| Job | Steps, in order | Runs against |
|---|---|---|
| `backend-unit` | `npm ci`, `npm run lint:check`, `npm run format:check`, `npm run typecheck`, `npm run build`, `npm test -- --ci`, `npm run docs:env -- --check` | Node from `ebalumba-back/.nvmrc` |
| `backend-pg` | `docker compose up --detach --build --wait postgres redis`, `npm run migration:run`, `npm run test:pg-integration`, `npm run test:e2e` | The compose PostgreSQL and Redis on 5433 / 6380 |
| `docker` | `docker compose up --detach --build --wait --wait-timeout 600` (the whole quick-start stack; `--wait` returns once every service is healthy, the backend once `/api/v1/health` answers 200), `npm ci` and `npm run demo:scenario -- --fast` on the host checkout (webhook secret from the job env), `docker compose exec -T --env CODE_REVISION=<sha> backend node dist/cli/cli.js rag:eval --golden` inside the backend container | The compose stack |
| `flutter` | `flutter pub get`, `dart format --output=none --set-exit-if-changed lib test`, `flutter analyze`, `flutter test` | Flutter stable channel |
| `audit` | `node tools/audit-banned-terms.mjs`, `node tools/check-markdown-links.mjs` | Node |

Notes on the choices:

- **Generated files.** `npm test` already contains the specs that compare
  generated files with a fresh generation (`docs/understanding-graph.md` and
  its README copy, the environment reference, the world files, the seed
  checks); `docs:env -- --check` repeats the environment check as its own
  step so a stale table is named in the job summary.
- **Database.** GitHub service containers must be prebuilt images and our
  PostgreSQL image (`docker/postgres`: PostGIS plus pgvector) is built from
  the repository, so `backend-pg` starts PostgreSQL and Redis from
  `docker-compose.yml` itself: the same image build, init script, superuser
  credentials (the e2e and drift specs create their own `it_*` databases),
  ports and health checks as a local stack. The job sets
  `POSTGRES_HOST=127.0.0.1`, `POSTGRES_PORT=5433`,
  `POSTGRES_USER`/`POSTGRES_PASSWORD`/`POSTGRES_DB=ebalumba`,
  `REDIS_HOST=127.0.0.1` and `REDIS_PORT=6380`; the runners add their own
  switches (`POSTGRES_INTEGRATION_TEST`, `E2E_DB`) and the demo scenario spec
  sets its own webhook secret.
- **Embedding model.** No unit, pg or e2e suite loads the real model (the e2e
  spec uses bag-of-words vectors), so nothing is downloaded or cached for
  them. The `docker` job covers the real model: the backend image prefetches
  it at build time, the first boot stores the labeled corpus with it, and the
  golden evaluation fails the job when its acceptance gate fails. That step
  passes `CODE_REVISION` (the commit hash) into the report.
- **No secrets.** No job needs an API key: AI stays off, and the provider
  suites (`test:integration`, `test:live-eval`) are not part of CI.
