# Ebalumba

Ebalumba monitors civil hazards (storms, floods, wildfires, hazardous
materials, utility outages, road incidents) across Arcadia, a fictional
country of seven states. It reads short messages from public sources,
understands each one with a deterministic-first pipeline (rules, aliases and
trusted message contracts, then retrieval of verified past decisions, and
only then a structured LLM call), aggregates the resulting signals into
canonical hazard events with a computed confidence, and delivers them live to
a Flutter map client next to the official alerts of each region. Every
decision is recorded per message, so it can be explained, measured and
replayed.

## What it demonstrates

- **NestJS modular monolith** with executable module boundaries
  ([architecture](docs/architecture.md#module-boundaries),
  `ebalumba-back/src/module-boundaries.spec.ts`).
- **PostgreSQL as the only database**: PostGIS point-to-region lookup
  behind `POST /geo/resolve` for clients that send coordinates (the Flutter
  client resolves its territory on the device), pgvector embeddings behind
  an HNSW index, a `pg_trgm` index for lexical retrieval
  ([storage](docs/architecture.md#storage-responsibilities),
  [ADR 0002](docs/adr/0002-pgvector-over-external-vector-db.md)).
- **LangGraph understanding pipeline**: a compiled `StateGraph` whose
  conditional edges decide which messages reach the LLM
  ([AI pipeline](docs/ai-pipeline.md#the-understanding-graph),
  [diagram below](#understanding-graph)).
- **Deterministic first, structured LLM output last**: detection rules,
  aliases with homonym tiers and message structure contracts decide most
  messages; the LLM answers through `withStructuredOutput` and a Zod schema,
  and the answer is validated again per claim
  ([ADR 0001](docs/adr/0001-deterministic-first.md),
  [structured call](docs/ai-pipeline.md#structured-llm-call-claim-linking)).
- **A tool-calling agent** for genuine place-name ties: a LangChain
  `createAgent` loop with six read-only Zod-typed tools, a step limit and an
  allowlist guard on its answer
  ([ambiguity agent](docs/ai-pipeline.md#ambiguity-agent)).
- **Verified-experience RAG**: every run is captured and shadow-evaluated;
  only reviewed experiences are VERIFIED, and a deterministic consensus gate,
  not the similarity score, decides whether retrieval may resolve a message
  ([RAG](docs/rag.md), [ADR 0004](docs/adr/0004-verified-experience-gate.md),
  [ADR 0005](docs/adr/0005-no-llm-written-rules.md)).
- **Golden-holdout evaluation** with an acceptance gate (precision on
  accepted, zero false END) and **hybrid retrieval** (cosine + trigram, fused
  by reciprocal rank fusion) measured side by side
  ([evaluation](docs/rag.md#evaluation), [report](docs/eval/latest.md)).
- **Multi-provider LLM through LangChain**: Gemini, OpenAI, Anthropic and
  Ollama, with request batching, a Redis answer cache, per-source budgets and
  a budget-aware fallback provider
  ([providers](docs/ai-pipeline.md#providers),
  [batching, cache, budgets, fallback](docs/ai-pipeline.md#batching)).
  Only the Gemini path has live provider suites
  (`src/ai/*.gemini.*.spec.ts`, opt-in); OpenAI, Anthropic and Ollama are
  covered by unit specs with stubbed models.
- **LangSmith tracing** through LangChain's own callbacks, off by default
  ([how to see a trace](docs/ai-pipeline.md#how-to-see-a-trace)).
- **Versioned prompts** pinned by regression specs, and **metrics** of how
  each message was resolved and how many LLM calls it cost
  ([prompts](docs/ai-pipeline.md#prompts-and-versions),
  [`GET /insights/pipeline`](#llm-calls-per-message)).
- **Event aggregation** with an explicit state machine, confidence from
  independent sources, retraction on source edits
  ([data model](docs/data-model.md)).
- **Live delivery over SSE** with REST catch-up
  ([delivery](docs/architecture.md#delivery)).
- **Flutter map client** (Android, Windows desktop): Riverpod, UI strings in
  ARB files (English), live list, local notifications and text-to-speech
  ([client README](ebalumba-front/README.md)).
- **TypeORM migrations** applied on boot, with a drift spec against the
  entities ([migrations](docs/operations.md#database-migrations)).
- **Tests without infrastructure by default**: unit specs with a scripted
  chat model, opt-in PostgreSQL, end-to-end and provider suites, and a
  static repository audit ([testing](docs/testing.md),
  [conventions](CONTRIBUTING.md)).
- **Continuous integration** on every push to `main` and every pull request
  ([workflow](.github/workflows/ci.yml), [CI jobs](docs/testing.md#continuous-integration)):
  lint, types, unit specs, the PostgreSQL and end-to-end suites against the
  compose database, the full Docker stack running the demo scenario and the
  golden-evaluation gate with the real embedding model, the Flutter checks,
  and the repository audit.

## Architecture

```mermaid
flowchart LR
  subgraph sources[Sources]
    TG[Telegram channels]
    DEMO[POST /demo/messages]
    OA[Official alerts<br/>demo timeline / signed webhook]
  end
  subgraph backend[ebalumba-back NestJS]
    ING[ingestion] --> GRAPH[processing<br/>LangGraph understanding graph]
    GRAPH --> RAG[rag<br/>verified experience]
    GRAPH --> AI[ai<br/>structured LLM call, agent]
    GRAPH --> THREAT[threat<br/>signals, aggregation, events]
    THREAT --> SSE[delivery<br/>SSE]
    OAM[official-alert] --> SSE
  end
  TG --> ING
  DEMO --> ING
  OA --> OAM
  backend --- PG[(PostgreSQL<br/>PostGIS, pgvector, pg_trgm)]
  backend --- RD[(Redis<br/>LLM answer cache)]
  AI -.-> LLM[Gemini / OpenAI / Anthropic / Ollama]
  SSE --> APP[Flutter client]
  APP -->|REST /api/v1| backend
```

One backend process serves the REST API under `/api/v1` (Swagger UI at
`/docs`), runs the understanding graph and the background workers. The
official-alert module takes one provider: the demo timeline, the signed
webhook, or, with `OFFICIAL_ALERT_PROVIDER=demo` and a webhook secret set,
both together through a composite provider. Modules,
data flow and the HTTP API are described in
[docs/architecture.md](docs/architecture.md).

### Understanding graph

Generated by `npm run graph:diagram` from the compiled graph in
`ebalumba-back/src/processing/graph/understanding.graph.ts` (copied from
[docs/understanding-graph.md](docs/understanding-graph.md)):

```mermaid
%%{init: {'flowchart': {'curve': 'linear'}}}%%
graph TD;
	__start__([<p>__start__</p>]):::first
	normalize(normalize)
	semantics(semantics)
	loadReplyContext(loadReplyContext)
	extract(extract)
	lookupAliases(lookupAliases)
	resolveLocation(resolveLocation)
	matchContract(matchContract)
	linkClaims(linkClaims)
	auditContract(auditContract)
	localRag(localRag)
	llmClaimLinking(llmClaimLinking)
	classify(classify)
	ambiguityAgent(ambiguityAgent)
	confidence(confidence)
	validate(validate)
	__end__([<p>__end__</p>]):::last
	__start__ --> normalize;
	ambiguityAgent --> confidence;
	confidence --> validate;
	extract --> lookupAliases;
	linkClaims --> auditContract;
	llmClaimLinking --> classify;
	loadReplyContext --> extract;
	lookupAliases --> resolveLocation;
	matchContract --> linkClaims;
	normalize --> semantics;
	resolveLocation --> matchContract;
	semantics --> loadReplyContext;
	validate --> __end__;
	auditContract -. &nbsp;contractFinalized&nbsp; .-> classify;
	auditContract -. &nbsp;deterministicFinalized&nbsp; .-> classify;
	auditContract -. &nbsp;ambiguityOnly&nbsp; .-> ambiguityAgent;
	auditContract -. &nbsp;open&nbsp; .-> localRag;
	localRag -. &nbsp;localRagAccepted&nbsp; .-> classify;
	localRag -. &nbsp;needsLlm&nbsp; .-> llmClaimLinking;
	classify -. &nbsp;ambiguous&nbsp; .-> ambiguityAgent;
	classify -. &nbsp;settled&nbsp; .-> confidence;
	classDef default fill:#f2f0ff,line-height:1.2;
	classDef first fill-opacity:0;
	classDef last fill:#bfb6fc;
```

## Quick start

Prerequisites: Docker with Compose v2, Node.js 22 (for the scenario CLI),
and the Flutter SDK for the client. From the repository root:

```bash
cp .env.example .env && docker compose up --build
```

The first boot builds the images (the local embedding model is baked into
the backend image), applies the migrations, seeds Arcadia and stores the
labeled RAG corpus. `GET http://127.0.0.1:4100/api/v1/health` answers 200
when it is done. In a second terminal:

```bash
cd ebalumba-back && npm ci && npm run demo:scenario
```

`npm ci` installs the TypeScript toolchain the CLI runs on. The scenario
posts fifteen scripted steps to the running backend one after another and,
after each, prints what happened and where to look: deterministic detection,
an alias (`the Lakes`), two sources merging into one event, route roles,
reply context, a trusted wire contract, a relay line, an advisory, an
all-clear, the `Millbrook` homonym, a source edit with retraction and the SSE
stream. It exits 1 if any check fails; `--fast` skips the pauses. With the
example `.env` it ends with `13 passed, 0 failed, 2 skipped`: the two skipped
steps need the settings below.

**Signed official-alert webhook.** Secrets are empty in the examples. Set a
secret in the root `.env`, recreate the backend and give the scenario the
same secret through its environment:

```bash
# root .env: OFFICIAL_ALERT_WEBHOOK_SECRET=local-webhook-secret
docker compose up -d
cd ebalumba-back && OFFICIAL_ALERT_WEBHOOK_SECRET=local-webhook-secret npm run demo:scenario
```

The scenario then also sends a forged delivery (refused with 401) and a
signed one that turns Highmoor red.

**LLM path.** In the root `.env` set `AI_ENABLED=true`, `AI_PROVIDER`
(`gemini`, `openai` or `anthropic`) and that provider's key
(`AI_GEMINI_API_KEY`, `AI_OPENAI_API_KEY` or `AI_ANTHROPIC_API_KEY`), then
`docker compose up -d` and run the scenario again: its deliberately vague
message goes through the structured LLM call. For a local model use
`AI_PROVIDER=ollama`, start it with `docker compose --profile ollama up -d`
and pull the model once with `docker compose exec ollama ollama pull llama3.2`.
`LANGSMITH_TRACING=true` with `LANGSMITH_API_KEY` sends the runs to
LangSmith ([details](docs/ai-pipeline.md#how-to-see-a-trace)).

**Client.** With the backend running:

```bash
cd ebalumba-front && flutter pub get && flutter run -d windows
```

`flutter run` targets an Android device or emulator instead (API base
`http://10.0.2.2:4100/api/v1`); prerequisites and other targets are in the
[client README](ebalumba-front/README.md).

Stop with `docker compose down`; `docker compose down -v` also deletes the
database volume. Running the backend on the host, the boot sequence and the
full environment reference are in [docs/operations.md](docs/operations.md).

## Services and ports

| Service | Host port | Notes |
|---|---|---|
| `backend` | 4100 | `http://127.0.0.1:4100/api/v1`, Swagger UI at `http://127.0.0.1:4100/docs` |
| `postgres` | 5433 | PostgreSQL 16 with PostGIS and pgvector (`ebalumba/postgres:16-postgis-pgvector`), user/password/database `ebalumba` (override with `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` in `.env`) |
| `redis` | 6380 | Redis 7.4: LLM answer cache, on by default in compose (`AI_CACHING_ENABLED`) and used once `AI_ENABLED=true`; live events go to the SSE stream in process |
| `ollama` | 11435 | Only with `docker compose --profile ollama up`; the backend reaches it inside the network |

Every port is published on the host loopback (`127.0.0.1`) only; see
[docs/operations.md](docs/operations.md) to reach the backend from a phone on
the LAN.

The commands use `127.0.0.1` rather than `localhost`: where `localhost`
resolves to IPv6 first, Docker Desktop's port forward may not answer on it.

## Evaluation

The labeled corpus (`ebalumba-back/seeds/rag/labeled-messages.jsonl`, 141
reviewed messages) is split into 109 VERIFIED experiences and a 32-message
golden holdout that never takes part in retrieval. `npm run rag:eval --
--golden --retrieval vector,hybrid` resolves the holdout through the live
retrieval and gate, without an LLM. Current result
([full report](docs/eval/latest.md)):

| Metric | `vector` | `hybrid` |
|---|---:|---:|
| Acceptance gate | PASS | PASS |
| Accepted by the gate (coverage) | 10 / 32 (31.3%) | 10 / 32 (31.3%) |
| Precision on accepted | 100.0% | 100.0% |
| False END | 0 | 0 |
| Missed actionable | 0 | 0 |
| Sent on to the LLM | 22 | 22 |

Hybrid retrieval changes which neighbours fill the candidate window of some
golden messages but no gate decision on this corpus: the cosine threshold,
not recall, limits coverage ([hybrid retrieval](docs/rag.md#hybrid-retrieval)).

### LLM calls per message

`GET /api/v1/insights/pipeline?period=hour|day` counts, per period, how each
message was resolved (`DETERMINISTIC`, `CONTRACT`, `LOCAL_RAG`, `LLM`,
`AGENT`, `UNRESOLVED`), the LLM calls, cache hits, batch sizes, budget waits
and fallback uses, `llmCallsPerMessage`, and the average duration of every
graph node. After one scenario run on a fresh volume with the example `.env`:

```bash
curl -s "http://127.0.0.1:4100/api/v1/insights/pipeline?period=day"
```

| Messages | DETERMINISTIC | CONTRACT | LOCAL_RAG | LLM | AGENT | UNRESOLVED | LLM calls |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 12 | 6 | 2 | 2 | 0 | 0 | 2 | 0 |

The two unresolved messages are the `Millbrook` tie and the edited text that
claims nothing; with AI enabled the tie goes to the ambiguity agent. As the VERIFIED corpus
grows, more messages move from `LLM` to `LOCAL_RAG`, and the series shows it.

## Scope and roadmap

This release covers ingestion, understanding, aggregation, delivery and the
client. The next steps are:

- **Authentication and registration.** The client API is anonymous and
  device-scoped: an installation id is the only client identity, and no route
  checks credentials. The demo write endpoints (`POST /demo/messages`,
  `PATCH /demo/messages/:rawMessageId`, `POST .../reprocess`) are anonymous
  and not rate limited, and each call runs the full pipeline (LLM budget,
  SSE to every client); keep the backend port off the public internet or
  behind an authenticating proxy
  ([exposure](docs/operations.md#exposure)).
- **Multi-tenancy.** One deployment serves one country catalogue, one set of
  sources and one corpus.
- **Remote push delivery.** Hazards reach the client over SSE while the app
  runs, with local notifications and speech on the device; push through a
  provider needs per-tenant credentials and comes with tenancy.
- **Horizontal scaling of the worker.** Processing is serialised by
  PostgreSQL advisory locks, but LLM budgets, batch queues, the alias index
  and the SSE subject live in process memory, so the backend runs as one
  instance.
- **Review of live captures.** VERIFIED experiences come only from the
  reviewed labeled corpus; live runs are captured and shadow-evaluated as
  CANDIDATE, and a review queue that promotes them is the next part of the
  RAG loop.
- **More sources and clients.** Telegram is the one networked source
  adapter and the official-alert feed is the demo timeline or the generic
  signed webhook; the client builds for Android and Windows, and Windows
  announces hazards with sound and speech but no system notification.

## Repository layout

```
ebalumba-back/        NestJS backend (TypeScript)
  src/                modules: ai, rag, processing, threat, geo, ingestion, ...
  src/database/       TypeORM migrations, seed runner
  seeds/              Arcadia world, rules, aliases, contracts, labeled RAG corpus
  tools/world/        deterministic generator of the Arcadia geography
  test/               end-to-end specs (incl. the demo scenario)
ebalumba-front/       Flutter client (Android, Windows)
docker/postgres/      PostgreSQL 16 image with PostGIS and pgvector
docker-compose.yml    postgres, redis, backend, optional ollama profile
docs/                 architecture, AI pipeline, RAG, data model, testing,
                      operations, ADRs, eval report, graph diagram
tools/                repository checks (audit-banned-terms.mjs, check-markdown-links.mjs)
```

Component READMEs: [backend](ebalumba-back/README.md),
[client](ebalumba-front/README.md), [seeds](ebalumba-back/seeds/README.md).
Coding conventions: [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Apache License 2.0. See [LICENSE](LICENSE).
