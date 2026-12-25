# Architecture

Ebalumba monitors civil hazards (storms, floods, wildfires, outages, ...) in
the fictional country of Arcadia. It reads messages from public sources,
understands each one with a deterministic-first pipeline, aggregates the
resulting signals into canonical events and delivers them live to a Flutter
map client. This page covers the runtime pieces, the backend modules and how
data moves between them. The understanding pipeline is described in
[ai-pipeline.md](ai-pipeline.md), the verified-experience RAG in
[rag.md](rag.md), the tables in [data-model.md](data-model.md) and running the
system in [operations.md](operations.md).

## Repository and runtime

| Path | What it is |
|---|---|
| `ebalumba-back/` | NestJS 11 modular monolith (TypeScript, TypeORM, LangChain/LangGraph); seeds in `seeds/`, world generator in `tools/` |
| `ebalumba-front/` | Flutter client (Android, Windows desktop): Riverpod, `flutter_map`, Dio, local notifications and TTS |
| `docker/postgres/` | PostgreSQL 16 image with PostGIS and pgvector (`ebalumba/postgres:16-postgis-pgvector`) |
| `docker-compose.yml` | Compose project `ebalumba`: `postgres` (host port 5433), `redis` (6380), `backend` (4100), optional `ollama` profile (11435) |
| `tools/audit-banned-terms.mjs` | Static repository audit (see [CONTRIBUTING.md](../CONTRIBUTING.md)) |
| `tools/check-markdown-links.mjs` | Checks that every relative link and anchor in the Markdown files resolves |
| `docs/` | This documentation |

```mermaid
flowchart LR
  subgraph sources[Sources]
    TG[Telegram channels]
    DEMO[POST /demo/messages]
    OA[Official alerts<br/>demo timeline / signed webhook]
  end
  subgraph backend[ebalumba-back]
    ING[ingestion] --> PROC[processing<br/>LangGraph understanding graph]
    PROC --> THREAT[threat<br/>signals, aggregation, events]
    PROC --> RAG[rag<br/>verified experience]
    PROC --> AI[ai<br/>LLM providers, agent]
    THREAT --> DEL[delivery<br/>SSE]
    OAM[official-alert] --> DEL
  end
  TG --> ING
  DEMO --> ING
  OA --> OAM
  PG[(PostgreSQL<br/>PostGIS, pgvector, pg_trgm)]
  RD[(Redis<br/>LLM answer cache)]
  backend --- PG
  backend --- RD
  AI -.-> LLM[Gemini / OpenAI / Anthropic / Ollama]
  DEL --> APP[Flutter client]
  APP -->|REST /api/v1| backend
```

The backend serves everything under `/api/v1` (URI versioning) with the
Swagger UI at `/docs`. One process runs the HTTP API, the understanding
pipeline and the background workers.

## Backend modules

Each module folder under `ebalumba-back/src` has a doc comment on its module
class (or a `README.md` where there is no module class) stating its
responsibility and boundaries.

| Module | Responsibility |
|---|---|
| `common/` | `CommonModule` (global): typed config (`AppConfig`, Zod env schema), JSON logger, request logging, exception filter. `common/bootstrap/` holds `BootstrapModule`, the startup orchestrator |
| `cache/` | `CacheModule` (global): the Redis connection for the LLM answer cache, with an in-memory fallback |
| `database/` | TypeORM connection, migrations, the `SeedRunner` and its seed steps |
| `source/` | Sources (type, trust weight, official flag, default region) and the networked source adapter (Telegram). `HTTP_API` sources need no adapter: their messages are pushed over HTTP |
| `ingestion/` | Raw message intake (dedupe by source and external id, edits, deletes), demo ingestion endpoints, adapter start |
| `processing/` | The understanding graph behind the `ThreatGraph` facade, run records, reply-context lifecycle, failed-message retry, recording of the unknown terms the claim-linking LLM reports |
| `ai/` | Chat model providers through LangChain, structured invocation (cache, budgets, fallback), batch coordinator, prompts, the claim linker (one structured LLM call per message) and the tool-calling ambiguity agent, the only agent. `ai/embeddings/` is the separate `EmbeddingModule` |
| `rag/` | Verified-experience corpus: capture, promotion, retrieval (vector or hybrid), local resolution, shadow evaluation, background worker; `rag/corpus/` is the labeled corpus bootstrap and golden eval |
| `geo/` | Region catalogue, location alias index with homonym tiers, PostGIS point lookup for `POST /geo/resolve` |
| `threat/` | Signals, aggregation into `ThreatEvent`/`InfoEvent`, the event state machine, confidence, TTL expiration, retraction, official all-clear, detection rules, threat-type catalogue, public read API |
| `official-alert/` | Official alert state per region and its coverage, fed by a provider strategy (`demo`, `webhook`, `none`); `demo` with `OFFICIAL_ALERT_WEBHOOK_SECRET` set is a composite provider that runs the demo timeline and the signed webhook together |
| `delivery/` | `SseService` and `StreamController` (`GET /stream`): the in-process live event stream |
| `insights/` | Read-only metrics: pipeline counts per period, one message's run, runtime state, shadow metrics, unknown terms |
| `installation/`, `preferences/` | Anonymous, device-scoped client installations (no accounts, no credentials) and their notification preferences |
| `health/` | `GET /health` |
| `cli/`, `demo-scenario/` | The command-line entry (`npm run cli`) and the scripted scenario it and the e2e spec run |

### Module boundaries

The dependency rules are executable: `src/module-boundaries.spec.ts` walks
the module tree of `AppModule` and of the CLI modules and fails when

- a module other than `CommonModule` or `CacheModule` is `@Global`;
- a provider is declared in two modules;
- an import needs `forwardRef` (an import cycle);
- `RagModule` can reach `ProcessingModule` (RAG reads run entities, never
  processing services);
- the labeled-corpus CLI module can reach `ProcessingModule` or `AiModule`
  (the corpus bootstrap never involves an LLM).

Other structural specs keep related lists in sync: `database-entities.spec.ts`
(every entity is registered), the migration drift spec (entities equal the
migrated schema), `cli.spec.ts` (every command has an npm alias) and
`env.schema.spec.ts` (`.env.example` and compose match the env schema).

Startup work belongs to `BootstrapModule` only. Feature modules export the
services it starts and never start work in `onModuleInit` or
`onApplicationBootstrap`; background jobs implement `BackgroundWorker` and are
listed in `bootstrap.module.ts`. The sequence is described in
[operations.md](operations.md#boot-sequence).

## Data flow

```mermaid
flowchart TD
  A[SourceAdapter / POST /demo/messages] --> B[IngestionService<br/>store RawMessage, dedupe, track edits]
  B --> C[ThreatGraph.run]
  C --> D[UnderstandingPipeline<br/>LangGraph graph, 15 nodes]
  D --> E[MessageUnderstandingRun<br/>persisted per message]
  D --> F[DownstreamPublisher]
  F --> G[SignalService<br/>one Signal per claim]
  G --> H[AggregationService / InfoAggregationService]
  H --> I[ThreatEvent / InfoEvent<br/>version++ on every visible change]
  I --> J[SseService<br/>threat.updated / info.updated]
  E -.-> K[RagBackgroundWorker<br/>capture CANDIDATE, shadow evaluation]
```

1. The Telegram adapter or the demo endpoint delivers a message. `IngestionService`
   stores it as a `RawMessage`; the same `(source_id, external_message_id)`
   is never stored twice. An edit that changes the text, or a delete, retracts
   the message's signals before it is processed again; a text edit of a
   message that already has replies only updates the stored text
   (see [data-model.md](data-model.md#retraction)).
2. `ThreatGraph` is the facade the rest of the backend calls (`run`,
   `reprocess`, `retryFailed`, `retract`). It takes a per-message PostgreSQL
   advisory lock (at most `PROCESSING_MAX_CONCURRENT` messages at once), runs
   the understanding graph and records the run. A message understood again
   (a failed-message retry, a reprocess request, a reply whose parent
   changed) first has its earlier signals retracted with the reason
   `REPROCESSED`.
3. The graph turns the message into resolved claims: deterministic rules,
   aliases and contracts first, then Local RAG, then one structured LLM call,
   and the tool-calling agent only for a genuine place-name tie.
4. `DownstreamPublisher` writes one `Signal` per claim, aggregates THREAT
   signals into `ThreatEvent`s and INFO signals into `InfoEvent`s, and emits
   SSE events for every changed event. A failure after a completed
   understanding run is retried from the stored run without calling the LLM
   again.
5. Asynchronously, `RagBackgroundWorker` captures every completed run as a
   CANDIDATE experience and runs shadow retrieval for it (see [rag.md](rag.md)).

Official alerts take a separate path: the configured provider reports
per-region changes to `OfficialAlertService`, which keeps the current state,
persists it and emits `official-alert.updated` on the SSE stream. They never become
signals; with `THREAT_OFFICIAL_ALL_CLEAR_ENABLED=true` a lifted official alert
can end matching hazard events (official all-clear worker).

## Storage responsibilities

| Store | Holds | Notes |
|---|---|---|
| PostgreSQL | Everything durable: raw messages, runs, signals, events, regions, aliases, rules, contracts, sources, official alert state, clients, RAG experiences and shadow evaluations | System of record. Schema owned by the migrations in `src/database/migrations/`. Advisory locks serialise message processing and event aggregation |
| PostGIS | Region outlines and centres as `geometry` columns (SRID 4326; a GiST index on the outline), read and written as GeoJSON | Point-to-region lookup, reachable only through `POST /geo/resolve`: an API for clients that send coordinates (a point outside every outline but within 25 km of one resolves to the community with the nearest centre and its state; beyond 25 km it answers 404). The Flutter client does not call it: it resolves its territory on the device from the cached region geometry (`ebalumba-front/lib/features/location`) |
| pgvector | 384-dim embeddings on `rag_experiences` (HNSW, cosine) | Retrieval only; nothing is decided from a vector without the RAG gate |
| `pg_trgm` | Trigram GIN index on `rag_experiences.canonical_text` | Lexical branch of hybrid retrieval |
| Redis | LLM answer cache (`AI_CACHING_ENABLED`) | Optional at runtime: when unreachable the cache falls back to process memory; `GET /health` reports it. Live events do not pass through Redis: `SseService` emits them in process |
| Process memory | LLM budgets, batch queues, the location alias index, the detection rule registry, the SSE subject | Rebuilt on start; a second backend instance would keep its own copies |

## Delivery

- **Live:** `GET /api/v1/stream` is a Server-Sent Events stream of
  `threat.updated`, `info.updated` and `official-alert.updated` events plus a
  `heartbeat` every 25 seconds (a timer per subscription). The server
  streams every event to every connected client; it does not filter by
  region or preference. Each threat event carries the event id and its
  `version`, so a client ignores stale updates.
- **Catch-up:** the stream does not replay missed events. A client that
  connects or reconnects loads the current state from
  `GET /threats/current`, `GET /info/current` and
  `GET /official-alerts/current`, then applies live events.
- **On the device:** the backend stores each installation's location and
  notification preferences (`PUT location`, `PUT preferences`), and the
  client applies them: on each live event it refetches the current events
  of the user's region, keeps only what concerns that region, and announces
  new hazards while it runs (display, an Android system
  notification, an alert sound, speech), driven by the per-type
  preferences.

SSE plus REST catch-up is a deliberate scope decision: remote push needs a
push provider account and per-tenant credentials, which belong with
authentication and tenancy, not with this release.

## HTTP API

| Group | Routes (under `/api/v1`) |
|---|---|
| Events | `GET threats/current`, `GET threats/history`, `GET info/current`, `GET info/history`, `GET stream` (SSE) |
| Catalogues | `GET catalog/threat-types`, `GET regions`, `GET regions/:stateId/children`, `POST geo/resolve`, `GET sources` |
| Official alerts | `GET official-alerts/current`, `GET official-alerts/tree`, `POST official-alerts/webhook` (HMAC-signed, open only with a webhook secret) |
| Demo ingestion | `POST demo/messages`, `PATCH demo/messages/:rawMessageId`, `POST demo/messages/:rawMessageId/reprocess` |
| Insights | `GET insights/pipeline`, `GET insights/runs/:rawMessageId`, `GET insights/runtime`, `GET insights/rag/shadow-metrics`, `GET insights/unknown-terms` |
| Clients | `POST installations`, `PUT location`, `GET preferences`, `PUT preferences` (anonymous and device-scoped: the installation id is the only key) |
| Health | `GET health` |

Request bodies are validated with `class-validator` DTOs at the controller,
and every external payload the pipeline trusts (LLM answers, seed files,
webhook bodies, environment) is parsed with Zod.

### Access

The API has no authentication and no rate limiting. The demo ingestion
routes are anonymous write endpoints that run the full pipeline on every
call (LLM budget, SSE events to every client), and the client routes take
the installation id with no proof of possession; only the official-alert
webhook checks a signature. `DEMO_INGESTION_ENABLED=false` makes the demo
routes answer 404. CORS headers are sent only for the browser origins in
`CORS_ORIGINS` (empty by default: same-origin only; the native clients send
no `Origin`). The backend is meant to run on a private network or behind an
authenticating proxy; see [operations.md](operations.md#exposure).

Swagger UI at `/docs` (OpenAPI JSON at `/docs-json`, both off with
`SWAGGER_ENABLED=false`) documents every route
with a summary, response and error schemas, Arcadia examples, the SSE event
payloads and the webhook signing recipe;
`src/common/swagger/swagger-completeness.spec.ts` keeps it complete.
