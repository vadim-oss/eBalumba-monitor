# ebalumba-back

The Ebalumba backend: a NestJS modular monolith that ingests hazard reports
about Arcadia, understands each message with a deterministic-first LangGraph
pipeline (rules, aliases, contracts, verified-experience RAG, then one
structured LLM call), aggregates the claims into hazard events and serves
them over REST and SSE.

The [root README](../README.md) has the overview and the Docker Compose quick
start; the design and runbooks live in [`docs/`](../docs):
[architecture](../docs/architecture.md), [AI pipeline](../docs/ai-pipeline.md),
[RAG](../docs/rag.md), [data model](../docs/data-model.md),
[testing](../docs/testing.md), [operations](../docs/operations.md) (boot
sequence, environment reference, logs, migrations, seeds, official alerts,
Telegram). Coding conventions are in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Run on the host

Node 22 (`.nvmrc`, the same major as the Docker image), PostgreSQL and Redis
from the compose file:

```bash
docker compose up -d postgres redis   # from the repository root; host ports 5433 / 6380
docker compose stop backend           # only if the compose backend runs: it holds port 4100
cd ebalumba-back
nvm use                               # or any Node 22
cp .env.example .env                  # credentials match the compose database
npm ci
npm run start:dev
```

The API listens on `http://127.0.0.1:4100/api/v1`, Swagger UI on
`http://127.0.0.1:4100/docs`. Every start applies pending migrations, then the
seeds from [`seeds/`](seeds/README.md), then stores the labeled RAG corpus
when its inputs changed; see
[operations.md](../docs/operations.md#boot-sequence). With the backend
running, `npm run demo:scenario` drives it through the scripted scenario.

## Commands

| Command | What it does |
|---|---|
| `npm run start:dev` / `start:debug` | Start in watch mode (with the inspector). |
| `npm run build` / `start:prod` | Compile to `dist/` / run the compiled app. |
| `npm run lint` | ESLint with `--fix` over `src`, `test`, `tools`, `scripts`. |
| `npm run lint:check` | The same ESLint run without fixing; any warning fails (CI). |
| `npm run typecheck` | `tsc --noEmit`, specs included. |
| `npm run format` | Prettier over `src`, `test`, `tools`, `scripts`. |
| `npm run format:check` | Prettier check of the same files (CI). |
| `npm test` | Unit and contract specs; offline, no `.env`, database or API key. |
| `npm run test:watch` / `test:cov` / `test:debug` | Jest in watch mode / with coverage / under the inspector. |
| `npm run test:pg-integration` | `*.pg.integration.spec.ts` against PostgreSQL (`POSTGRES_*`). |
| `npm run test:e2e` | The application in-process, including the demo scenario (PostgreSQL and Redis). |
| `npm run test:integration` / `test:live-eval` | Gemini-backed specs; the runner exits 1 when the shell exports no `AI_GEMINI_API_KEY`. |
| `npm run test:embedding-integration` | Smoke test of the real local embedding model. |
| `npm run migration:run` / `migration:revert` / `migration:show` | Apply / revert the last / list migrations (`POSTGRES_*` from the environment or `.env`); `:prod` variants use `dist/`. |
| `npm run migration:generate -- src/database/migrations/<Name>` | Generate a migration from the entity diff, then register it (see [CONTRIBUTING.md](../CONTRIBUTING.md#database-migrations)). |
| `npm run seeds:generate` | Regenerate `seeds/regions.geo.json` and the client map assets from `tools/world/`. |
| `npm run cli -- help` | List the CLI commands; `npm run cli -- <command> --help` prints one command's usage. |
| `npm run demo:scenario [-- --fast] [--base-url <url>] [--webhook-secret <s>]` | Drive a running backend through the scripted scenario and check every outcome (the webhook secret defaults to `OFFICIAL_ALERT_WEBHOOK_SECRET`, the backend to `PORT` on 127.0.0.1). |
| `npm run graph:diagram` | Regenerate [`docs/understanding-graph.md`](../docs/understanding-graph.md) from the compiled graph. |
| `npm run docs:env [-- --check]` | Regenerate (or check) the environment reference in `docs/operations.md`. |
| `npm run rag:corpus:bootstrap` | Store `rag/labeled-messages.jsonl` of `SEED_DIR` (default `seeds/`) as the VERIFIED corpus and golden holdout. |
| `npm run rag:eval -- --golden` | Score the golden holdout against the live corpus (or pass a dataset directory). |
| `npm run rag:eval:what-if -- --golden` | Score alternative gate policies. |
| `npm run rag:corpus:revalidate` | Read-only integrity audit of the live corpus. |
| `npm run rag:shadow:replay` | Read-only replay of captured messages against the current corpus. |
| `npm run telegram:login` | Interactive Telegram login that prints a `TELEGRAM_SESSION` value. |

The CLI commands exit with 0 on success, 1 on failure and 2 on a usage error.
These `npm run` wrappers run the TypeScript sources through `ts-node` and are
for this checkout; inside the backend container use the compiled CLI,
`docker compose exec backend node dist/cli/cli.js <command> ...` (see
[operations.md](../docs/operations.md#command-line-tools)).
Which environment each test suite needs, and how to point it at the compose
database, is in [testing.md](../docs/testing.md); the RAG commands are
explained in [rag.md](../docs/rag.md).

## Layout

```
src/            Nest modules (one folder each; see docs/architecture.md)
src/cli/        the CLI entry and its commands
src/database/   data source, migrations, seed runner
seeds/          Arcadia world, hazard catalogue, rules, aliases, contracts, labeled RAG corpus
test/           e2e specs and the pg integration schema helper
tools/world/    deterministic generator of the Arcadia geography
scripts/        runners of the opt-in test suites
Dockerfile      production image with the embedding model baked in
```

## License

Apache License 2.0. See [LICENSE](LICENSE).
