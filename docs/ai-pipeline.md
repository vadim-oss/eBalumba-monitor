# AI pipeline

How a raw message is understood: the processing order, the LangGraph
understanding graph and its nodes, the structured LLM call, the tool-calling
ambiguity agent, budgets, batching, cache, fallback, prompts and tracing. The
RAG step is described in [rag.md](rag.md); the graph is drawn in
[understanding-graph.md](understanding-graph.md) (generated).

## Processing order

Every message goes through the cheapest step that can decide it, and the LLM
is the last resort:

1. normalisation and reply context (a message is stored once per source and
   external id at ingestion, so the graph never sees a second copy);
2. deterministic extraction: detection rules (`seeds/threat-detection-rules.json`),
   the location alias index with its homonym tiers, dictionaries for roles,
   movement and time windows;
3. trusted message structure contracts for official sources (a validated
   contract finalises the message, method `RULE`);
4. the deterministic claim gate for unambiguous free text (method `DETERMINISTIC`);
5. Local RAG: retrieval of VERIFIED experience and a consensus gate (method
   `LOCAL_RAG`, when `RAG_AUTO_RESOLVE_ENABLED=true`);
6. one structured claim-linking LLM call (method `LLM`), batched, cached and
   budgeted;
7. the tool-calling ambiguity agent, only for a genuine top-tier tie between
   same-named places (method `AGENT`).

The run records the method in `resolution_method` (`ResolutionMethod`:
`RULE`, `DETERMINISTIC`, `ALIAS`, `LOCAL_RAG`, `LLM`, `AGENT`). `ALIAS` is
set by `lookupAliases` when a place was found through the alias index and
the rule extraction alone was not deterministic; a later step that decides
the message replaces it with its own method. `GET /insights/pipeline` folds
`ALIAS` (and a `RULE` run that no contract finalised) into its
`DETERMINISTIC` bucket.

Confidence is never set by a model: it is computed from the source weight
and the resolution confidences (see [Confidence](#confidence)). With
`AI_ENABLED=false` steps 6 and 7 do not run; a message that needs them is
stored as unresolved. `GET /api/v1/insights/pipeline` reports per hour or day
how many messages each step decided and how many LLM calls, cache hits,
budget waits and fallback uses there were.

## The understanding graph

`src/processing/graph/understanding.graph.ts` builds a LangGraph `StateGraph`
over one channel, `state` (a `ProcessingState`, replaced on every step). It is
compiled once (`understanding-graph.provider.ts`) and invoked by
`UnderstandingPipeline` per message with `runName: 'understanding'`, the
message ids as metadata and a recursion limit of the node count plus one.
Each node gets a copy of the previous state (`ProcessingState.clone()`), and
the graph records each node's duration in `state.timing.nodeDurations`
(stored on the run as `node_durations_ms`).

| Node key | Class | What it does |
|---|---|---|
| `normalize` | `NormalizeMessageNode` | NFKC, lower case (`en`), URL removal, whitespace and line-break normalisation, text hash |
| `semantics` | `MessageSemanticsNode` | Source namespace, source emoji, semantic text |
| `loadReplyContext` | `LoadReplyContextNode` | Loads the bounded reply chain (depth, characters, same source, cycle-safe) and its place names |
| `extract` | `DeterministicExtractionNode` | Detection rules, location mentions, information time windows |
| `lookupAliases` | `LookupAliasesNode` | Alias index lookup of every place phrase |
| `resolveLocation` | `ResolveLocationNode` | Tier selection between same-named places; ambiguous groups are kept for the agent |
| `matchContract` | `MatchContractNode` | Parses the message with the structure contracts bound to its source |
| `linkClaims` | `LinkClaimsNode` | Links hazard and place mentions into claim hints; finalises by contract (RULE) or by the deterministic claim gate (DETERMINISTIC) |
| `auditContract` | `AuditContractNode` | Stamps contract match and finalisation verdict on the raw message |
| `localRag` | `LocalRagResolutionNode` | Retrieval and consensus gate over VERIFIED experience |
| `llmClaimLinking` | `ClaimLinkingNode` | The structured claim-linking LLM call; its `unknownMentions` (validated as exact substrings of the message) are the only source of unknown terms |
| `classify` | `ClassifyThreatNode` | Decides ACTIONABLE when claims were completed without RAG or the LLM |
| `ambiguityAgent` | `AmbiguityResolutionNode` | The tool-calling agent for top-tier place ties |
| `confidence` | `CalculateConfidenceNode` | Deterministic signal confidence |
| `validate` | `ValidateNode` | Re-validates every resolved claim against `ResolvedClaimSchema` (Zod) |

The conditional edges are pure functions in `graph/understanding-routes.ts`:

| After | Route | Next |
|---|---|---|
| `auditContract` | `contractFinalized`, `deterministicFinalized` | `classify` (skips Local RAG and the LLM) |
| `auditContract` | `ambiguityOnly` (gate rejected only for a top-tier tie, AI on) | `ambiguityAgent` |
| `auditContract` | `open` | `localRag` |
| `localRag` | `localRagAccepted` / `needsLlm` | `classify` / `llmClaimLinking` |
| `classify` | `ambiguous` / `settled` | `ambiguityAgent` / `confidence` |

Node guards that encode the same routing stay in each node's `skipReason`
as a safety net for standalone calls; skipped nodes and taken routes are
logged at `debug`. `npm run graph:diagram` regenerates
[understanding-graph.md](understanding-graph.md), and its spec fails when the
committed diagram differs from the compiled graph.

## Deterministic claim gate

`src/processing/claims/deterministic-claim-gate.ts` is a pure function that
finalises free text without RAG or an LLM when the claim hints are complete
and unambiguous: one hazard type (or a family resolved by specificity), every
place resolved to one region by name, roles from the dictionary, action START
or an all-clear END. Each refusal has a reason (`DeterministicClaimRejection`:
`REPLY_CONTEXT`, `AMBIGUOUS_LOCATION`, `IMPLICIT_LOCATION`,
`INCOMPLETE_CLAIM`, `NON_THREAT_CLAIM`, ...), stored in the run's extraction
snapshot and shown by `GET /insights/runs/:rawMessageId`. Replies and INFO
messages always go on to Local RAG or the LLM. The gate can be switched off
with `PROCESSING_DETERMINISTIC_FINALIZE_ENABLED=false`.

## Location resolution

When a phrase matches several regions, a state in brackets right after the
mention (`Calderwick (Southport)`) narrows strictly, and the nearest header
line (`Southport:`) and the source's default state narrow softly. Then the
most senior tier wins (`location-tier-selection.ts`): tier 1 holds the
country, a state, a district, an official region name (`REGION_NAME`, the
name a region carries in the catalogue) and a community-centre city or town;
tier 2 any other city or town; tier 3 a village community centre; tier 4 any
other settlement. Inside tier 1 the country, a state, a district or an
official region name ranks above a city, and a city above a town.
Several regions in the winning tier stay ambiguous and go to the ambiguity
agent (`Millbrook` exists in three states). A bracket or header that rules
out every candidate drops the mention instead of picking a namesake
elsewhere.

Districts resolve as `DISTRICT`; claims stay at state or community level,
while signals (`district_ids`) and threat events (`district_id`) keep the
district, so district events of one state stay apart and an event without a
community gets a `markerPoint` (the district centre) in
`GET /api/v1/threats/current`.

## Official alert relays

The official wire source also relays the official alert state
(`Riverton (Northfield)` + `Red level alert. Stay indoors!`, or
`Official alert lifted:` with a bullet list of places). The official alert
layer already shows this, so a relay must not create hazards:

- contract `WIRE_OFFICIAL_RELAY_V1` (engine `official_alert_relay`, bound to
  the wire source in `seeds/source-message-structure-contracts.json`) needs a
  full match and a known location for every place;
- a matched relay is finalised as `SERVICE / NON_ACTIONABLE` without claims,
  Local RAG or LLM (`claims_link_reason = official_alert_relay`); an unknown
  place (`relay_place_unresolved`) or another shape takes the usual path;
- the generic all-clear rule skips `alert lifted`; the all-clear of a named
  hazard (`flood warning lifted`) still ends that hazard;
- other sources follow the same rule through the claim-linking prompt.

A general all-clear in the text does not end threat events: they end by the
official all-clear (`THREAT_OFFICIAL_ALL_CLEAR_ENABLED=true`) or by TTL.

## Structured LLM call (claim linking)

`ClaimLinker` sends one request per message through
`LlmBatchCoordinator` and `AiInvocationService`:

- **Prompt:** `src/ai/prompts/claim-linking.prompt.ts`, a LangChain
  `ChatPromptTemplate`. The system prompt holds the rules; the message, its
  reply context and the candidate regions go only into the human message as
  JSON, so text inside a message cannot rewrite the instructions.
- **Output:** the Zod schema in `src/ai/schemas/claim-linking.schema.ts`,
  requested through `withStructuredOutput` (JSON schema for Gemini, OpenAI and
  Ollama, a forced tool call for Anthropic) and validated with Zod for every
  provider alike. An answer that does not validate counts as a failed call.
  Each claim is checked again on its own: a claim that names a region the
  request did not offer (`allowedRegionIds`) is rejected. Accepted claims
  become `ResolvedClaim`s, the single output contract of every resolution
  path.
- **Freshness:** a LIVE message older than `PROCESSING_MAX_MESSAGE_AGE_MINUTES`
  gets no LLM call. A message that needed the LLM and got no answer fails
  (`LlmUnavailableError`) and is retried with backoff (15 s up to 5 min) by
  the failed-message retry worker (a pass every
  `PROCESSING_FAILED_RETRY_INTERVAL_SEC`, default 10 s); BULK messages (demo ingestion,
  reprocessing, CLI) are not limited by freshness.

### Batching

`LlmBatchCoordinator` collects requests with the same provider, model, prompt
id, prompt version and schema version for `AI_LLM_BATCH_WINDOW_SEC` (default
5 s) or until `AI_LLM_BATCH_MAX_SIZE` (25) and sends them as one call. The
call has one JSON schema for the whole batch: an envelope
`{ results: [{ requestId, result }] }` whose `result` is the prompt's item
schema, shared by every item (`llm-batch.schema.ts`). Each item carries its
own request id; the batch instructions tell
the model to treat items independently and never copy a region or claim
across items, and each item's result is validated separately. An item
without a valid result goes to the fallback provider on its own. A batch of
one is sent as a plain request.

### Cache

With `AI_CACHING_ENABLED=true`, validated answers of the primary provider
are cached in Redis for `AI_CACHE_TTL_SEC`; a fallback answer is returned
but never cached, so every read, built with the primary provider and model,
finds only primary answers. The key is a SHA-256 over provider, model, prompt id,
prompt version, schema version, normalised text, the relevant context and the
generation parameters, so a prompt or model change never reads an old answer.
Nothing about the cache is stored in PostgreSQL.

### Budgets

`AiBudgetService` (in process) meters primary requests per minute: overall
(`AI_MAX_CALLS_PER_MINUTE`), per community source
(`AI_MAX_CALLS_PER_SOURCE_PER_MINUTE`) and per official source
(`AI_MAX_CALLS_PER_OFFICIAL_SOURCE_PER_MINUTE`), with a separate budget for
BULK messages (`AI_BULK_MAX_CALLS_PER_MINUTE`). The slot is taken per
request, after a cache miss and before the request joins a batch, so a batch
of N items has used N slots although it is one provider call. A request over
budget waits up to `AI_BUDGET_MAX_WAIT_SEC`, freshest message first, then
goes to the fallback. Each fallback call takes a slot of the fallback's own
per-minute and per-day budget.
`GET /insights/runtime` shows the current window.

### Fallback

`AiInvocationService` asks the fallback provider (`AI_FALLBACK_PROVIDER`,
default `none`) when the primary errors, times out, returns an invalid answer
or is over budget. A hosted fallback without its API key is not used; the
backend logs one warning at startup.
The fallback has its own per-minute and per-day budget and is never used for
a stale message. LangChain's `withFallbacks()` is not used because it retries
any error without metering and hides which provider answered; here each
attempt is logged and traced with the provider and model that really ran,
and only the primary's answers reach the cache.

## Ambiguity agent

`src/ai/agents/ambiguity-resolver.agent.ts` resolves a top-tier tie (for
example `Millbrook`, a village in three states) with a ReAct agent built by
`createAgent` from the `langchain` package (a LangGraph loop):

- **Tools** (`src/ai/tools/`, LangChain `tool()` with Zod input schemas, all
  read-only): `find_settlement`, `search_location_aliases`,
  `get_region_hierarchy`, `get_recent_source_messages`, `get_source_profile`,
  `get_active_events`. Source-scoped tools take the source from the run
  context, never from model arguments.
- **Answer:** forced into the prompt's response schema
  (`AmbiguityAgentResponseSchema`, or its evidence-free variant when
  `AI_INCLUDE_EVIDENCE_IN_RESPONSE_ENABLED=false`) through
  `responseFormat: toolStrategy(...)` (a final tool call named
  `ambiguity_resolution`, portable across providers).
- **Limits:** `AI_AGENT_MAX_STEPS` (default 4) model calls, enforced as LangGraph
  `recursionLimit = 2 × AI_AGENT_MAX_STEPS`, and `AI_TIMEOUT_MS` per model
  call (a call over it aborts the run, including a pending budget wait).
  Every model call takes a budget slot through a `wrapModelCall` middleware
  and is written to the LLM call log.
- **Guards:** no model call for fewer than two distinct candidate regions; a
  region id outside the candidate set is rejected; a step-limit overrun, a
  missing or invalid answer leaves the tied claim without a place (no signal
  for it) and records `ambiguity_agent:<reason>` on the run instead of
  throwing.
- No fallback provider and no answer cache: tool results change over time.

## Providers

`ChatModelFactory` builds a LangChain `BaseChatModel` per provider and
`LangChainAiModelProvider` adapts it to the internal `AiModelProvider`
interface (structured output, timeout through `AbortSignal.timeout`, usage
and finish reason from the response metadata). Provider retries are off
(`maxRetries: 0`); retries and fallback are the pipeline's decision.

| `AI_PROVIDER` | LangChain class | Default model (`AI_MODEL` empty) | Key |
|---|---|---|---|
| `gemini` | `ChatGoogle` (`@langchain/google`) | `gemini-3.1-flash-lite` | `AI_GEMINI_API_KEY` |
| `openai` | `ChatOpenAI` | `gpt-5-mini` | `AI_OPENAI_API_KEY` |
| `anthropic` | `ChatAnthropic` | `claude-haiku-4-5` | `AI_ANTHROPIC_API_KEY` |
| `ollama` | `ChatOllama` | `llama3.2` | none (`AI_OLLAMA_BASE_URL`; compose profile `ollama`) |

Only the Gemini path has live provider suites (`src/ai/*.gemini.*.spec.ts`,
run by `npm run test:integration` and `npm run test:live-eval` with a key).
OpenAI, Anthropic and Ollama are covered by unit specs with stubbed models
(`chat-model.factory.spec.ts`, `langchain-ai-model.provider.spec.ts`,
`ai-invocation.fallback.spec.ts`), which check construction, structured
output wiring and fallback, not a real provider's answers.

Embeddings are separate (`EmbeddingModule`): the in-process
`Xenova/multilingual-e5-small` model through `@xenova/transformers` (default,
384 dimensions, `query:`/`passage:` prefixes) or OpenAI
`text-embedding-3-small` shortened to 384 dimensions
(`AI_EMBEDDING_PROVIDER=openai`). Every stored vector records its provider,
model and dimensions, and retrieval only compares vectors of the configured
provider and model.

## Confidence

Computed by the pure formulas in `src/common/scoring/confidence-formula.ts`
(used by `ConfidenceService` in `src/threat/` and by the Local RAG claim
builder), never by a model:

- per signal: `sourceWeight × min(locationConfidence, threatConfidence,
  relationConfidence)`, each factor and the result clamped to [0, 1];
- per event: `1 − Π(1 − cᵢ)` over the confirming evidence, one value per
  independent source, so two reports from one source do not count twice.

## Prompts and versions

| Prompt | Id | Version | Response schema version |
|---|---|---|---|
| Claim linking | `claim-linking` | 16 (`CLAIM_LINKING_PROMPT_VERSION`) | `7` (`CLAIM_LINKING_SCHEMA_VERSION`) |
| Ambiguity resolution | `ambiguity-resolution` | 8 (`AMBIGUITY_RESOLUTION_PROMPT_VERSION`) | `2` (`AMBIGUITY_RESPONSE_SCHEMA_VERSION`) |

A prompt is a `PromptDefinition` (`src/ai/prompts/prompt-definition.ts`): id,
version, schema version, template and Zod response schema. The id and
version travel into the cache key, the batch key, the LLM call log and the
trace metadata. The regression specs pin the rule text word for word
(`claim-linking.prompt.regression.spec.ts`), the version, the injection rules
and the tool list of the agent prompt (`ambiguity-resolution.prompt.spec.ts`),
so a prompt change is a visible, versioned change: edit the text, bump the
version (and the schema version when the schema changes), update the pins.
Agent behaviour is specified with `ScriptedChatModel`
(`src/ai/testing/scripted-chat-model.ts`), a `BaseChatModel` that returns
scripted tool calls and answers, so no spec calls a real provider.

## How to see a trace

Every LangChain run the pipeline starts can be sent to
[LangSmith](https://smith.langchain.com) through LangChain's own callback
integration: with tracing on, LangChain attaches its `LangChainTracer` to each
run and uploads it in the background. The backend never calls LangSmith
itself. Tracing is off by default; then no tracer is attached, so runs cost
nothing extra and open no connection. Jest forces it off in every run
(`test/jest.setup-env.ts`), so specs never reach LangSmith.

### 1. Turn it on

Set these in `ebalumba-back/.env` (host run) or in the root `.env` (Docker
Compose passes them to the backend container):

| Variable | Value |
|---|---|
| `LANGSMITH_TRACING` | `true` (default `false`) |
| `LANGSMITH_API_KEY` | an API key from LangSmith, Settings → API Keys (required when tracing is on; the backend refuses to start without it) |
| `LANGSMITH_PROJECT` | project the traces are filed under (default `ebalumba`; LangSmith creates it on the first trace) |
| `LANGSMITH_ENDPOINT` | empty for the hosted US service; `https://eu.api.smith.langchain.com` for the EU region, or the URL of a self-hosted instance |

The variables are validated by the Zod schema in
`src/common/config/env.schema.ts`. At startup the `ConfigModule` loader
(`configuration.ts`) writes the validated values back into the process
environment once (`exportLangSmithEnvironment`), which is where LangChain reads
them. It also writes `false` into the older switches `LANGCHAIN_TRACING_V2`,
`LANGSMITH_TRACING_V2` and `LANGCHAIN_TRACING` when tracing is off, so a stray
shell variable cannot turn tracing on behind the schema's back.

To see LLM calls in the trace, also set `AI_ENABLED=true` and the key of the
selected `AI_PROVIDER`. With AI off the trace still shows the graph and every
node, just no model runs.

### 2. Send a message

Start the backend (`docker compose up --build`, or `npm run start:dev` in
`ebalumba-back`) and post a message. A vague one reaches the LLM:

```bash
curl -X POST http://127.0.0.1:4100/api/v1/demo/messages \
  -H 'Content-Type: application/json' \
  -d '{"sourceExternalId":"northfield-watch","externalMessageId":"trace-1",
       "text":"something nasty is heading our way from the hills"}'
```

The response carries the `rawMessageId`. A homonym such as Millbrook (a tie
between places in several states) goes to the ambiguity agent instead.

### 3. Find it in LangSmith

Open the project (`ebalumba` by default). Each message is one root run named
`understanding`; its children are the graph nodes, and inside the
`llmClaimLinking` or `ambiguityAgent` node the model runs.

| Run | `runName` | Tags | Metadata |
|---|---|---|---|
| Graph invocation, one per message | `understanding` | `understanding`, source kind, `graph` | `rawMessageId`, `sourceId`, `sourceKind` |
| Claim-linking call for one message | `claim-linking` | `understanding`, source kind, `claim-linking` | the above plus `promptId`, `promptVersion`, `provider`, `model`, `batchId`, `batchSize` |
| Claim-linking call for several messages | `claim-linking-batch` | `understanding`, every source kind in the batch, `claim-linking` | `rawMessageIds`, `sourceIds`, `sourceKinds` (lists) plus `promptId`, `promptVersion`, `provider`, `model`, `batchId`, `batchSize` |
| Ambiguity agent run (tool calls + final answer) | `ambiguity-agent` | `understanding`, source kind, `ambiguity-agent` | `rawMessageId`, `sourceId`, `sourceKind`, `promptId`, `promptVersion`, `provider`, `model` |

The source kind is the lower-cased source type (`telegram`, `http_api`,
`mock`), or `unknown-source`. Child runs inherit the tags and
metadata of their parent, so the chat model run inside a node is found by the
same filters. `provider` and `model` name the provider that was actually
called: when the fallback provider answers, its call is a separate run with
the fallback's name and model.

Useful filters in the runs table (Filter → Tags / Metadata, or the filter
query box):

- one message: metadata `rawMessageId` = the id from the response;
- a prompt version: metadata `promptId` = `claim-linking` and
  `promptVersion` = `16`, the version in `src/ai/prompts/claim-linking.prompt.ts`;
- one stage or source kind: tag `ambiguity-agent`, tag `telegram`;
- one provider: metadata `provider` = `anthropic`.

Batched calls: claim-linking requests of several messages that arrive within
`AI_LLM_BATCH_WINDOW_SEC` are sent as one LLM call. That call is one run,
filed under the trace of the message whose request opened or filled the
batch, and its metadata lists every message in `rawMessageIds`. The other
messages' traces show their `llmClaimLinking` node waiting for the batch; find
the shared call by filtering on `batchId` or on a `rawMessageIds` entry. With
the default window of 5 seconds the claim-linking node of a lone message
also waits up to 5 seconds before the call starts.

Traces are uploaded in the background, so they show up a few seconds after the
message is processed.
