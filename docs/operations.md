# Operations

Running the backend, its boot sequence, configuration, logs, migrations and
seeds. Architecture is in [architecture.md](architecture.md); test suites are
in [testing.md](testing.md).

## Running

### Docker Compose

From the repository root:

```bash
cp .env.example .env
docker compose up --build
```

| Service | Host port | Notes |
|---|---|---|
| `backend` | 4100 | `http://127.0.0.1:4100/api/v1`, Swagger UI at `/docs` |
| `postgres` | 5433 | `ebalumba/postgres:16-postgis-pgvector`, user/password/db `ebalumba` unless `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` are set in the root `.env` (they configure the backend service too), volume `ebalumba_postgres_data` |
| `redis` | 6380 | Redis 7.4: the LLM answer cache (`AI_CACHING_ENABLED`, on by default in compose; used once `AI_ENABLED=true`) |
| `ollama` | 11435 | Only with `docker compose --profile ollama up`; the backend reaches it as `http://ollama:11434` |

Every port is published on the host loopback (`127.0.0.1:<port>`) only; the
Android emulator reaches it as `10.0.2.2`. For a phone on the LAN, change the
backend mapping in `docker-compose.yml` to `"4100:4100"` (all interfaces),
keeping the [Exposure](#exposure) notes in mind.

The root `.env` only fills the `${...}` placeholders of the backend service
(log level, AI provider, model and keys, fallback provider and model, LLM
answer cache, embedding provider and model, `RAG_RETRIEVAL_MODE`, LangSmith,
official alert provider and webhook secret); every other backend variable is
fixed in `docker-compose.yml` or takes its schema default. Compose differs
from the schema defaults in a few places: `NODE_ENV=production`,
`HOST=0.0.0.0` (inside the container; the port mapping keeps the API on the
host loopback) and `AI_CACHING_ENABLED=true`, since the stack runs Redis
anyway. The backend container reports healthy once
`GET /api/v1/health` answers 200 (the image `HEALTHCHECK`, which
`docker compose up --wait` waits for); it waits for PostgreSQL to be healthy and for Redis only to
start, since Redis is just the LLM answer cache. The backend image is
`node:22-bookworm-slim` and has the local embedding model baked in
(`AI_EMBEDDING_CACHE_DIR=/app/models`), so the first boot needs no download.

The first boot on an empty volume migrates, seeds Arcadia and stores the
labeled RAG corpus; `GET /api/v1/health` answers 200 when it is done. Then:

```bash
cd ebalumba-back
npm ci
npm run demo:scenario            # posts the scripted messages and checks every outcome
```

`demo:scenario` talks to `http://127.0.0.1:<PORT>/api/v1` (`PORT` from the
environment or `ebalumba-back/.env`, default 4100; `--base-url` to change,
`--fast` to skip the pauses). It also delivers an official alert through the
signed webhook when `OFFICIAL_ALERT_WEBHOOK_SECRET` is set in its environment
(or `ebalumba-back/.env`) to the backend's secret; `--webhook-secret` overrides
it, but a command-line value is visible in the process list.

### On the host

With PostgreSQL and Redis from compose (`docker compose up -d postgres redis`;
if the compose backend is running, `docker compose stop backend` frees port
4100):

```bash
cd ebalumba-back
cp .env.example .env             # PostgreSQL credentials match the compose database
npm ci
npm run start:dev                # or: npm run build && npm run start:prod
```

A host run listens on `HOST=127.0.0.1` (this machine only); the startup line
`Listening on <address>:<port>` names the bound address. Set `HOST=0.0.0.0`
to reach it from the LAN (an Android phone, say), keeping the
[Exposure](#exposure) notes in mind.

The first use of the embedding model on the host downloads it into
`AI_EMBEDDING_CACHE_DIR` (`.cache/embeddings`) and logs one line about it:
at boot when the labeled corpus has to be stored, otherwise on the first
message that reaches retrieval.

### Command-line tools

The `npm run <script>` CLI wrappers (`npm run cli -- <command>`,
`rag:eval`, `rag:corpus:revalidate`, `demo:scenario`, ...; see
[ebalumba-back/README.md](../ebalumba-back/README.md#commands)) run
`src/cli/cli.ts` through `ts-node` and are for the host checkout after
`npm ci`. The runtime image has no `ts-node` and no sources; run a command
there against the compiled CLI:

```bash
docker compose exec backend node dist/cli/cli.js help
docker compose exec backend node dist/cli/cli.js rag:eval --golden
```

CI runs the golden evaluation this way (with `-T` and
`--env CODE_REVISION=<commit>`). `demo:scenario` only talks HTTP to the
backend, so it runs from the host checkout against the compose stack.

## Boot sequence

`main.ts` creates the application; `ApplicationBootstrap`
(`src/common/bootstrap/`) then runs these phases in order, each awaited, and
the HTTP port opens only after the last one. A failing phase logs
`startup_phase_failed` and aborts the start.

| Phase | What it does |
|---|---|
| `database` | Applies pending migrations (`DataSource.runMigrations`, one transaction each) |
| `seed` | `SeedRunner`: threat types, regions, aliases, detection rules, sources, contracts, labeled RAG corpus (see [Seeds](#seeds)) |
| `indexes` | Installs the language dictionary and builds the location alias index (the detection rules were reloaded by their seed step) |
| `official-alerts` | Restores the stored official alert state, starts the configured provider |
| `ingestion` | Starts the enabled source adapters: Telegram with `TELEGRAM_ENABLED=true`, otherwise none (`HTTP_API` sources are fed through the demo ingestion endpoints) |
| `workers` | Reconciles reply context first: replies processed with an incomplete context whose parent or missing ancestor is now stored are reprocessed (only replies published within `PROCESSING_MAX_MESSAGE_AGE_MINUTES`, oldest first, at most `STARTUP_RECONCILE_LIMIT`, 200, of each kind per start, one summary line); then starts the background workers: threat expiration, info expiration, official all-clear (when enabled), failed-message retry, RAG capture and shadow evaluation |

A clean first boot prints ten lines at `log` level and nothing at `warn`;
[boot-log.example.txt](boot-log.example.txt) is a captured first boot and
restart of the compose backend. Shutdown (SIGINT, SIGTERM) stops the
official alert provider, the workers (the RAG worker finishes its pass in
flight) and the connections.

## Configuration

The backend reads its environment in exactly one place:
`src/common/config/env.schema.ts`, a Zod schema with coercion and defaults.
`configuration.ts` maps the parsed values into the typed `AppConfig`; CLI
commands parse only the variables they need (`parseEnvSubset`). Blank values
count as unset. An invalid environment stops the start with one line per
problem. ESLint forbids `process.env` outside `src/common/config/`.

Rules across variables:

- `AI_ENABLED=true` requires the key of the selected `AI_PROVIDER`
  (`AI_GEMINI_API_KEY`, `AI_OPENAI_API_KEY` or `AI_ANTHROPIC_API_KEY`; Ollama
  needs none).
- `AI_EMBEDDING_PROVIDER=openai` requires `AI_OPENAI_API_KEY`, even with AI
  off (embeddings serve RAG).
- `LANGSMITH_TRACING=true` requires `LANGSMITH_API_KEY`.
- `OFFICIAL_ALERT_PROVIDER=webhook` requires `OFFICIAL_ALERT_WEBHOOK_SECRET`.
  With `demo` and a secret, the demo timeline and the webhook both run.

`ebalumba-back/.env.example` lists every variable with a one-line comment and
its default (secrets empty); `env.schema.spec.ts` keeps it, the root
`.env.example` and the compose backend environment in line with the schema.

### Environment reference

Generated from the Zod schema (type, default) and the `.env.example` comments
(description) by `npm run docs:env`; `npm run docs:env -- --check` exits 1
when it is stale, and so does `docs-env.command.spec.ts`.

<!-- env-reference:start (generated by `npm run docs:env`; do not edit) -->

| Variable | Type | Default | Description |
|---|---|---|---|
| `NODE_ENV` | development \| production \| test | `development` | Runtime mode: development \| production \| test; production hides internal error details from HTTP responses (the default suits a host run; compose and the image set production). |
| `PORT` | integer > 0 | `4100` | HTTP port of the API (routes under /api/v1, Swagger UI at /docs). |
| `HOST` | string | `127.0.0.1` | Interface the API listens on: 127.0.0.1 = this machine only (host run); compose sets 0.0.0.0 inside the container. |
| `CORS_ORIGINS` | string | (empty) | Browser origins allowed to call the API (comma separated, * = any); empty = same-origin only (native clients and the bundled Swagger UI need none). |
| `SWAGGER_ENABLED` | boolean | `true` | Serve the Swagger UI and OpenAPI document under /docs. |
| `DEMO_INGESTION_ENABLED` | boolean | `true` | Accept the demo ingestion routes (POST/PATCH /api/v1/demo/messages); false answers 404 on them. |
| `LOGGING_FORMAT` | json \| plain | `json` | Log line format: json \| plain. |
| `LOG_LEVEL` | error \| warn \| log \| debug \| verbose | `log` | Most detailed level written: error \| warn \| log \| debug \| verbose. |
| `LOG_FILE_PATH` | string | (empty) | Size-rotated copy of the log; empty = stdout only, relative paths start at the backend root. |
| `LOG_FILE_MAX_SIZE_MB` | integer > 0 | `20` | Maximum size of one log file before it rotates, in megabytes. |
| `LOG_FILE_MAX_FILES` | integer >= 0 | `5` | Rotated log files kept next to the current one. |
| `LOG_REQUESTS_ENABLED` | boolean | `false` | Log one line per HTTP request. |
| `POSTGRES_HOST` | string | `127.0.0.1` | PostgreSQL host (compose publishes the database on 127.0.0.1:5433). |
| `POSTGRES_PORT` | integer > 0 | `5433` | PostgreSQL port. |
| `POSTGRES_USER` | string | **required** | PostgreSQL user (required; matches the local compose database). |
| `POSTGRES_PASSWORD` | string | **required** | PostgreSQL password (required; the local compose database uses this value). |
| `POSTGRES_DB` | string | **required** | PostgreSQL database name (required). |
| `PROCESSING_MAX_CONCURRENT` | integer > 0 | `4` | Maximum parallel understanding pipelines (each holds one advisory-lock connection). |
| `PROCESSING_MAX_MESSAGE_AGE_MINUTES` | integer > 0 | `30` | LIVE messages older than this get no LLM call or retry; Telegram backfills and the startup reply reconciliation look back this far. |
| `PROCESSING_DETERMINISTIC_FINALIZE_ENABLED` | boolean | `true` | Finalize unambiguous free text from deterministic claims, without Local RAG or the LLM. |
| `PROCESSING_FAILED_RETRY_INTERVAL_SEC` | integer > 0 | `10` | Interval of the failed-message retry pass in seconds. |
| `REPLY_CONTEXT_MAX_DEPTH` | integer > 0 | `12` | Maximum reply ancestors loaded as context for one message (every source type and the RAG corpus). |
| `REPLY_CONTEXT_MAX_CHARS` | integer > 0 | `12000` | Maximum characters of reply context for one message (every source type and the RAG corpus). |
| `SEED_DIR` | string | `./seeds` | Seed directory applied on boot (regions, aliases, sources, contracts, rules); relative to the backend root. |
| `REDIS_HOST` | string | `127.0.0.1` | Redis host (compose publishes Redis on 127.0.0.1:6380). |
| `REDIS_PORT` | integer > 0 | `6380` | Redis port. |
| `TELEGRAM_ENABLED` | boolean | `false` | Start the Telegram source adapter (needs the three credentials below). |
| `TELEGRAM_API_ID` | string | (empty) | Telegram application id from my.telegram.org (secret). |
| `TELEGRAM_API_HASH` | string | (empty) | Telegram application hash from my.telegram.org (secret). |
| `TELEGRAM_SESSION` | string | (empty) | Session string printed by `npm run telegram:login` (secret). |
| `OFFICIAL_ALERT_PROVIDER` | demo \| webhook \| none | `demo` | Official alert provider: demo (seeds/official-alerts.demo.json timeline) \| webhook (signed POST) \| none. |
| `OFFICIAL_ALERT_DEMO_LOOP_SEC` | integer > 0 | `600` | Length of one demo timeline loop in seconds; the timeline then restarts. |
| `OFFICIAL_ALERT_WEBHOOK_SECRET` | string | (empty) | HMAC-SHA256 secret of the signed webhook (secret; required for webhook, with demo it also opens the webhook). |
| `AI_ENABLED` | boolean | `false` | Allow LLM calls; when false every message resolves deterministically or through Local RAG. |
| `AI_PROVIDER` | gemini \| openai \| anthropic \| ollama | `gemini` | Primary LLM provider: gemini \| openai \| anthropic \| ollama. |
| `AI_MODEL` | string | (empty) | Primary model name; empty = the provider's default model. |
| `AI_GEMINI_API_KEY` | string | (empty) | Gemini API key (secret; required when AI_ENABLED=true and AI_PROVIDER=gemini). |
| `AI_OPENAI_API_KEY` | string | (empty) | OpenAI API key (secret; required when AI_ENABLED=true and AI_PROVIDER=openai, or for the openai fallback). |
| `AI_OPENAI_BASE_URL` | URL | `https://api.openai.com/v1` | Base URL of the OpenAI-compatible API. |
| `AI_OPENAI_REASONING_EFFORT` | minimal \| low \| medium \| high | `low` | Reasoning effort requested from OpenAI reasoning models: minimal \| low \| medium \| high. |
| `AI_ANTHROPIC_API_KEY` | string | (empty) | Anthropic API key (secret; required when AI_ENABLED=true and AI_PROVIDER=anthropic, or for the anthropic fallback). |
| `AI_OLLAMA_BASE_URL` | URL | `http://127.0.0.1:11435` | Ollama server URL (the compose `ollama` profile publishes it on host port 11435). |
| `AI_TIMEOUT_MS` | integer > 0 | `30000` | Timeout of one primary model call in milliseconds. |
| `AI_FALLBACK_PROVIDER` | gemini \| openai \| anthropic \| ollama \| none | `none` | Fallback when the primary gives no valid answer or is over budget: none \| gemini \| openai \| anthropic \| ollama (hosted ones need their key; without it the backend warns at startup and runs without a fallback). |
| `AI_FALLBACK_MODEL` | string | (empty) | Fallback model name; empty = the fallback provider's default model. |
| `AI_FALLBACK_TIMEOUT_MS` | integer > 0 | `20000` | Timeout of one fallback call in milliseconds. |
| `AI_FALLBACK_MAX_CALLS_PER_MINUTE` | integer >= 0 | `10` | Fallback calls allowed per minute (0 = none). |
| `AI_FALLBACK_MAX_CALLS_PER_DAY` | integer >= 0 | `500` | Fallback calls allowed per day (0 = none). |
| `AI_MAX_CALLS_PER_MINUTE` | integer >= 0 | `20` | Live primary calls per minute (0 = none); a call over it waits up to AI_BUDGET_MAX_WAIT_SEC, then falls back. |
| `AI_MAX_CALLS_PER_SOURCE_PER_MINUTE` | integer >= 0 | `6` | Live primary calls per minute for one community source (0 = none). |
| `AI_MAX_CALLS_PER_OFFICIAL_SOURCE_PER_MINUTE` | integer >= 0 | `15` | Live primary calls per minute for one official source (0 = none). |
| `AI_BUDGET_MAX_WAIT_SEC` | integer >= 0 | `90` | Longest wait for a budget slot in seconds (freshest message first). |
| `AI_BULK_MAX_CALLS_PER_MINUTE` | integer >= 0 | `10` | Separate per-minute budget for BULK messages (demo ingestion, reprocessing; 0 = none). |
| `AI_CACHING_ENABLED` | boolean | `false` | Cache validated LLM answers in Redis. |
| `AI_CACHE_TTL_SEC` | integer > 0 | `43200` | Lifetime of a cached LLM answer in seconds. |
| `AI_LLM_RESPONSES_LOGGING_ENABLED` | boolean | `false` | Log every LLM request and raw response (verbose; for debugging prompts). |
| `AI_INCLUDE_THINKING_SUMMARIES` | auto \| none | `auto` | Ask Gemini for thinking summaries: auto \| none. |
| `AI_INCLUDE_EVIDENCE_IN_RESPONSE_ENABLED` | boolean | `true` | Ask the model for evidence excerpts in structured answers. |
| `AI_LLM_BATCH_WINDOW_SEC` | integer >= 0 | `5` | Window in seconds for grouping LLM requests of one prompt into a batch call. |
| `AI_LLM_BATCH_MAX_SIZE` | integer > 0 | `25` | Maximum requests in one batch call. |
| `AI_AGENT_MAX_STEPS` | integer > 0 | `4` | Model calls (tool rounds plus the final answer) the ambiguity agent may make per candidate group. |
| `AI_EMBEDDING_PROVIDER` | local \| openai | `local` | Embedding provider: local (in-process @xenova/transformers, no network) \| openai (needs AI_OPENAI_API_KEY). |
| `AI_EMBEDDING_MODEL` | string | (empty) | Embedding model (384 dimensions, fixed by the pgvector column); empty = Xenova/multilingual-e5-small (local) or text-embedding-3-small (openai). |
| `AI_EMBEDDING_CACHE_DIR` | string | `.cache/embeddings` | Download cache of the local embedding model; relative paths start at the backend root. |
| `LANGSMITH_TRACING` | boolean | `false` | Send LangChain runs (graph, LLM calls, agent) to LangSmith; false = no tracer, no network. |
| `LANGSMITH_API_KEY` | string | (empty) | LangSmith API key (secret; required when LANGSMITH_TRACING=true). |
| `LANGSMITH_PROJECT` | string | `ebalumba` | LangSmith project the traces are filed under. |
| `LANGSMITH_ENDPOINT` | URL | (empty) | LangSmith API endpoint; empty = the hosted service (set it for EU or self-hosted LangSmith). |
| `RAG_CAPTURE_ENABLED` | boolean | `true` | Capture every completed understanding run as a CANDIDATE experience row. |
| `RAG_SHADOW_RETRIEVAL_ENABLED` | boolean | `true` | Run shadow retrieval and gate evaluation in the background worker. |
| `RAG_AUTO_RESOLVE_ENABLED` | boolean | `true` | Let an accepted Local RAG result (VERIFIED corpus, gate passed) replace the LLM call. |
| `RAG_CORPUS_BOOTSTRAP_ON_BOOT` | boolean | `true` | Store seeds/rag/labeled-messages.jsonl as the corpus at startup when it (or what it is understood against) changed. |
| `RAG_AUTO_RESOLVE_THRESHOLD` | number 0..1 | `0.95` | Minimum cosine similarity of verified neighbours for an actionable auto-resolve. |
| `RAG_AUTO_IGNORE_THRESHOLD` | number 0..1 | `0.98` | Minimum cosine similarity of verified neighbours for an auto-ignore. |
| `RAG_TOP_K` | integer > 0 | `5` | Neighbours retrieved per query. |
| `RAG_RETRIEVAL_MODE` | vector \| hybrid | `vector` | How Local RAG retrieves neighbours: vector (pgvector cosine) or hybrid (cosine + pg_trgm, fused by reciprocal rank). |
| `RAG_MIN_VERIFIED_NEIGHBORS` | integer > 0 | `3` | Verified neighbours that must agree before an actionable auto-resolve. |
| `RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS` | integer > 0 | `3` | Distinct sources among the agreeing non-actionable verified neighbours required before an auto-ignore. |
| `RAG_MIN_SKELETON_AGREEMENT` | number 0..1 | `1` | Share of neighbours whose claim skeleton must match (0..1). |
| `RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT` | number 0..1 | `1` | Share of neighbours whose message class must match for an auto-ignore (0..1). |
| `RAG_WORKER_INTERVAL_SEC` | integer > 0 | `5` | Poll interval of the RAG background worker in seconds. |
| `RAG_WORKER_BATCH_SIZE` | integer > 0 | `20` | Runs the RAG worker takes per poll. |
| `RAG_WORKER_CONCURRENCY` | integer > 0 | `2` | Runs the RAG worker processes in parallel. |
| `THREAT_EXPIRATION_CHECK_INTERVAL_SEC` | integer > 0 | `10` | Interval of the hazard and information event expiration check in seconds. |
| `THREAT_OFFICIAL_ALL_CLEAR_ENABLED` | boolean | `false` | End hazard events when the official alert for their region is lifted. |
| `THREAT_OFFICIAL_ALL_CLEAR_MIN_AGE_SEC` | integer >= 0 | `300` | Seconds since an event's last evidence before an official all-clear may end it. |
| `CODE_REVISION` | string | (empty) | Code revision recorded in rag:eval reports (CI sets the commit hash); empty = unknown. |

<!-- env-reference:end -->

## Logs

- One JSON object per line on stdout: `ts`, `level`, `context`, then the
  message (`LOGGING_FORMAT=plain` for a readable form). A structured event
  (`official_alert_changed`, `event_changed`, `llm_call_summary`, ...) puts
  its fields, `event` first, at the top level of the line; any other text is
  the `message` field.
- Credentials are removed from every line: fields such as `password`,
  `apiKey`, `authorization` or `token` are replaced with `[redacted]`, and
  API keys and bearer tokens inside free text are masked. Failed and slow
  SQL statements (`postgres_query_failed`, `postgres_query_slow` after two
  seconds) are logged with their parameter count, never the parameter values.
- `LOG_LEVEL` (`error`, `warn`, `log`, `debug`, `verbose`; default `log`)
  sets the most detailed level written. Per-message detail (skipped graph
  nodes, routes, RAG capture, batch flushes) is at `debug`; Nest's own startup
  lines are at `verbose`.
- `LOG_FILE_PATH` adds a size-rotated copy of the log
  (`LOG_FILE_MAX_SIZE_MB`, `LOG_FILE_MAX_FILES`); relative paths start at the
  backend root, and `logs/` is git-ignored.
- `LOG_REQUESTS_ENABLED=true` logs one line per HTTP request (`api_request`);
  for a failed request the error itself is logged once, by the exception
  filter (`unhandled_exception`).
- `AI_LLM_RESPONSES_LOGGING_ENABLED=true` logs every LLM request and raw
  response, for prompt debugging only.

What happened to one message is easier to read from
`GET /api/v1/insights/runs/:rawMessageId` (path, decision, gate rejection,
contract, LLM and RAG use, location mentions with roles and candidates,
claims, signals and events) than from the log.

## Database migrations

The schema is owned by TypeORM migrations in `src/database/migrations/`,
registered in order in `database-migrations.ts`; `synchronize` is off. The
application applies pending migrations in its `database` boot phase. By hand:

| Command | What it does |
|---|---|
| `npm run migration:show` | Lists applied and pending migrations |
| `npm run migration:run` | Applies pending migrations |
| `npm run migration:revert` | Reverts the last migration |
| `npm run migration:generate -- src/database/migrations/<Name>` | Generates a migration from the entity changes (needs a database at the latest migration) |
| `npm run migration:{show,run,revert}:prod` | The same over the compiled `dist/database/data-source.js` (inside the image: `docker compose exec backend npm run migration:show:prod`) |

All of them read the `POSTGRES_*` variables (shell or `.env`). The rules for
writing migrations are in [CONTRIBUTING.md](../CONTRIBUTING.md#database-migrations).

## Seeds

`ebalumba-back/seeds/` (`SEED_DIR`) holds everything a clean database needs;
`seeds/README.md` describes each file. On every start the seed steps run in
this order and report one summary line each (`+n` inserted, `n updated`,
`n removed` or `unchanged`); an invalid seed file stops the start. A second
run with unchanged files changes nothing, but the steps treat existing rows
differently:

| Step | File | Existing rows |
|---|---|---|
| threat types | `threat-types.json` | The table is made equal to the file: missing types inserted, drifted rows rewritten, types absent from the file removed |
| regions | `regions.geo.json` (generated, see below) | Upserted by `code`; regions absent from the file are left in place, so signals and events that reference them stay valid. The official alert coverage index is rebuilt after a change |
| aliases | `location-aliases.json` plus every region and settlement name | Upserted; every alias row comes from the seed (`source` = `SEED`), and aliases absent from the file stay in place, counted as unchanged. Nothing is deleted |
| rules | `threat-detection-rules.json` | Upserted (`source` = `SEED`); enabled rules absent from the file are disabled and counted as removed, so an edited expression replaces the old rule. Nothing is deleted; the in-memory rule registry is reloaded |
| sources | `sources.json` | Insert-only: sources that do not exist yet are added, existing rows keep their operator-tuned values |
| contracts | `message-structure-contracts.json`, `source-message-structure-contracts.json` | Upserted (every row has `origin` = `SEED`); bindings absent from the file are disabled, and a definition absent from the file is disabled once no enabled binding uses it. Nothing is deleted |
| rag corpus | `rag/labeled-messages.jsonl`, skipped when its inputs hash is unchanged (`RAG_CORPUS_BOOTSTRAP_ON_BOOT`) | Unchanged rows stay, a changed row gets a new run and experience (the old one is retracted), a removed row is retracted ([seeds/rag/README.md](../ebalumba-back/seeds/rag/README.md)) |

`dictionaries.json` (movement, roles, reply phrases, time windows) is read by
the `indexes` phase, and `official-alerts.demo.json` by the demo official
alert provider. The Arcadia geography is generated: `npm run seeds:generate`
(`tools/generate-world.ts`, seeded PRNG) writes `seeds/regions.geo.json` and
the client's `assets/map/arcadia_outline.geojson` and
`arcadia_place_labels.json`; a spec fails when the committed files differ
from a fresh generation.

## Official alerts

`OFFICIAL_ALERT_PROVIDER` selects the provider:

- `demo` (default): plays `seeds/official-alerts.demo.json` in a loop of
  `OFFICIAL_ALERT_DEMO_LOOP_SEC` seconds (Lakeshire severe weather RED, then
  YELLOW, then cleared; Eastmarch flood YELLOW throughout).
- `webhook`: `POST /api/v1/official-alerts/webhook` accepts a JSON array of
  `{ regionCode, alertType, level, active, occurredAt }`. Header
  `x-timestamp` is Unix seconds within five minutes of the server clock;
  `x-signature` is the hex HMAC-SHA256 of `<x-timestamp>.<raw body>` with
  `OFFICIAL_ALERT_WEBHOOK_SECRET`, compared in constant time. An
  `occurredAt` more than five minutes in the future is rejected (400), and so
  is a `regionCode` of a seeded region that cannot carry an alert (the
  country): only state, district and community codes are accepted. A code no
  seeded region answers to is skipped (`skippedRegionCodes`); a change older
  than the latest applied change of the same alert type in that region is a
  late delivery and is ignored.
- `none`: no official alerts.

```bash
BODY='[{"regionCode":"HIGHMOOR","alertType":"WILDFIRE","level":"RED","active":true,"occurredAt":"2026-10-08T12:00:00Z"}]'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "$OFFICIAL_ALERT_WEBHOOK_SECRET" | sed 's/^.* //')
curl -X POST http://127.0.0.1:4100/api/v1/official-alerts/webhook \
  -H 'Content-Type: application/json' -H "x-timestamp: $TS" -H "x-signature: $SIG" \
  -d "$BODY"
```

## Telegram

The Telegram adapter is the networked source adapter. Set `TELEGRAM_API_ID`
and `TELEGRAM_API_HASH` (from my.telegram.org), run `npm run telegram:login`
once to get `TELEGRAM_SESSION`, set `TELEGRAM_ENABLED=true` and add enabled
sources of type `TELEGRAM` (the channel as `externalId`) to
`seeds/sources.json`; the adapter reads no channel that is not a source. On
start it backfills each channel from its last seen message, at most
`PROCESSING_MAX_MESSAGE_AGE_MINUTES` minutes back, and then follows new, edited
and deleted posts (an edit that removes all text counts as a deletion). It
subscribes to a channel before backfilling it, so a
post published during the backfill is not missed: live updates of the
channel are held back until its backfill is done and then delivered in
order, without the versions the backfill already delivered. The stored
cursor only moves past contiguous deliveries; when the backfill stops early
(a failed delivery or more history than it pages), live posts leave
the cursor alone until the next start, which backfills the gap again. The adapter retries its first connection for two hours;
after that teleproto reconnects on its own. When the adapter gives up
(invalid configuration, unauthorized session, no connection within the two
hours, or a connection teleproto stopped reconnecting) `GET /api/v1/health`
shows it as `failed` and the status as `degraded`. The seeded sources are
`HTTP_API` sources fed through the demo ingestion endpoints.

## Exposure

No route of the backend checks credentials, and none is rate limited:

- The demo write endpoints `POST /api/v1/demo/messages`,
  `PATCH /api/v1/demo/messages/:rawMessageId` and
  `POST /api/v1/demo/messages/:rawMessageId/reprocess` are anonymous and on
  by default; `DEMO_INGESTION_ENABLED=false` makes them answer 404. Each call
  runs the full pipeline: it can spend the LLM budget and emits SSE events to
  every connected client.
- The Swagger UI and OpenAPI document under `/docs` are served unless
  `SWAGGER_ENABLED=false`.
- CORS headers are sent only for the origins listed in `CORS_ORIGINS`
  (`*` allows any); empty, the default, leaves browsers on their same-origin
  policy. Native clients send no `Origin` and need no entry.
- `PUT /api/v1/location` and `PUT /api/v1/preferences` take the installation
  id in the body with no proof of possession: anyone who holds an id can
  change that installation's location and preferences.
- Only `POST /api/v1/official-alerts/webhook` is protected, by its HMAC
  signature.

Do not expose the backend port (4100) publicly. Keep it on a private
network, or put it behind a reverse proxy that authenticates callers (and
blocks `/api/v1/demo/*` for clients that only read).

## Health and runtime state

- `GET /api/v1/health`: 200 with `status` `ok` when PostgreSQL answers, the
  required extensions are installed and no source adapter failed; 200 with
  `degraded` when a source adapter (Telegram) gave up; 503 with `down` when
  PostgreSQL does not answer or an extension is missing. `redis` (`up`,
  `down`, or `disabled` while the LLM answer cache is off, when no connection
  is opened) and the adapter states (`sources`) are reported alongside; Redis
  never changes the status (the backend runs without it). The image
  `HEALTHCHECK` calls this route and passes on any 200, so a `degraded`
  backend stays healthy and a `down` one turns unhealthy.
- `GET /api/v1/insights/runtime`: AI on/off, provider and the live LLM budget
  window, Local RAG mode and VERIFIED corpus size, official alert provider
  and whether the webhook is open.
- `GET /api/v1/insights/pipeline?period=hour|day`: per-period counts of how
  messages were resolved, LLM calls, cache hits, budget waits, fallback uses
  and average node durations.

## Dependency audit

`npm audit --omit=dev` in `ebalumba-back` reports no known vulnerability in
the production dependency tree. Three transitive packages are pinned through
`overrides` in `package.json` because their parents still ask for affected
ranges:

| Override | Parent | Why it is safe |
|---|---|---|
| `js-yaml` ^5.4.3 | `@nestjs/swagger` | Same major as the parent's range; the Swagger document builds unchanged (`swagger-completeness.spec.ts`) |
| `sharp` ^0.35.5 | `@xenova/transformers` | Loaded by the library's image helpers only; Ebalumba embeds text, and the embedding smoke (`npm run test:embedding-integration`) passes with it |
| `protobufjs` ^7.6.6 | `onnx-proto` (via `onnxruntime-web`) | Never loaded in Node: the Node build of `onnxruntime-web` does not import `onnx-proto` |

The full `npm audit` still lists moderate advisories in `js-yaml` 3 and
`sprintf-js`, pulled in by Jest's coverage instrumentation
(`babel-plugin-istanbul` -> `@istanbuljs/load-nyc-config`). They are
development-only: that code reads the repository's own configuration during
`npm run test:cov`, is not part of the image and never sees outside input. No
fixed `js-yaml` 3 release exists, and the parent needs the version 3 API.
