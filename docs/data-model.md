# Data model

PostgreSQL is the system of record. Every table below is declared by a
TypeORM entity (listed in `ebalumba-back/src/database/database-entities.ts`)
and created by the migrations in `src/database/migrations/`; the migration
drift spec fails when the two differ. Names are snake_case; constraint and
index names come from `ReadableNamingStrategy` (`<table>_pkey`,
`<table>_<columns>_idx`, ...).

## Core flow

```mermaid
erDiagram
  sources ||--o{ raw_messages : "delivers"
  raw_messages ||--o{ message_understanding_runs : "understood by"
  raw_messages ||--o{ signals : "claims"
  message_understanding_runs ||--o{ signals : "produced"
  signals ||--o{ threat_event_evidence : "confirms"
  threat_events ||--o{ threat_event_evidence : "built from"
  signals ||--o{ info_event_items : "feeds"
  info_events ||--o{ info_event_items : "built from"
  message_understanding_runs ||--o| rag_experiences : "captured as"
  message_understanding_runs ||--o{ rag_shadow_evaluations : "evaluated by"
  regions ||--o{ regions : "parent"
  regions ||--o{ location_aliases : "named by"
```

| Table | Entity | What a row is |
|---|---|---|
| `sources` | `Source` | A message source: type (`TELEGRAM`: read by the Telegram adapter; `HTTP_API`: pushed over HTTP, used by the seeded sources; `DATASET`: synthetic sources of the labeled RAG corpus, never live), external id, trust weight, official flag, default region, channel signatures, last seen message id |
| `raw_messages` | `RawMessage` | One source message as received: text, normalised text and hash, published/edited/received times, processing status, retry schedule, contract audit fields. Unique per `(source_id, external_message_id)` |
| `message_understanding_runs` | `MessageUnderstandingRun` | One run of the understanding graph over a raw message: status, processing path, resolution method (`RULE`, `DETERMINISTIC`, `ALIAS`, `LOCAL_RAG`, `LLM`, `AGENT`; see [ai-pipeline.md](ai-pipeline.md#processing-order), insights count `ALIAS` as `DETERMINISTIC`), message decision and class, gate rejection, input contract and match/validation stamps, downstream stage reached (`SIGNAL_PERSIST`, `AGGREGATION`, `SSE`), LLM provider/model/usage counters, node durations, and JSON snapshots of the state (message, extraction, reply context, claims) |
| `signals` | `Signal` | One resolved claim of one message: kind (`THREAT`/`INFO`), action (`START`/`UPDATE`/`END`), hazard type, location role and source, region ids per level, confidence breakdown (source, location, threat, total), resolution method, movement direction, info horizon and forecast window, reply link, retraction stamp |
| `threat_events` | `ThreatEvent` | The canonical state of one hazard in one place: type, status, scope (`COUNTRY`/`STATE`/`DISTRICT`/`COMMUNITY`), region ids, confidence, started/last evidence/ended times, end reason, TTL, movement direction, `version` |
| `threat_event_evidence` | `ThreatEventEvidence` | Link of a signal (and its source) to the event it confirms |
| `info_events` | `InfoEvent` | An informational item (advisory, forecast) for a country or state with a display horizon; status `ACTIVE`/`EXPIRED` |
| `info_event_items` | `InfoEventItem` | Link of an INFO signal to its info event |
| `threat_official_alert_clears` | `ThreatOfficialAlertClear` | An official alert lifted for a region code and alert type (`cleared_at`), read by the official all-clear worker to end matching hazard events |
| `official_region_alerts` | `OfficialRegionAlertEntity` | Current official alert per region code and alert type (`SEVERE_WEATHER`, `FLOOD`, `WILDFIRE`, `HAZMAT`, `RADIATION`, ...) with level `RED`/`YELLOW` and version |

## Reference data (seeded)

Written by the seed steps from `ebalumba-back/seeds/` on every start; a
second run with unchanged files changes nothing. Each step reconciles rows
absent from the seed in its own way (threat types are removed; regions and
aliases stay; rules and contracts are disabled; sources are only inserted);
see [operations.md](operations.md#seeds).

| Table | Entity | Seed file |
|---|---|---|
| `regions` | `Region` | `regions.geo.json`: country, 7 states, 21 districts, 63 communities with their outline (`geometry`, PostGIS `geometry(Geometry,4326)` with a GiST index) and centre (`center`, `geometry(Point,4326)`), both read and written as GeoJSON; a community's `parent_id` is its state and `district_id` its district; `official_region_code` links official alerts; `threat_coverage_parent_id` makes Arcadia City covered by Lakeshire |
| `location_aliases` | `LocationAlias` | `location-aliases.json` plus the region and settlement names: phrase → region with kind (`NAME`, `SETTLEMENT`, `NICKNAME`, `ABBREVIATION`, `COLLOQUIAL`, `MISSPELLING`), settlement kind and centre flag (the tier model) |
| `threat_detection_rules` | `ThreatDetectionRule` | `threat-detection-rules.json`: exact or regex keyword rules per hazard type, action and specificity |
| `threat_type_configs` | `ThreatTypeConfig` | `threat-types.json`: hazard catalogue (parent, label, speech label, icon, colour, TTL, sound class, severity) |
| `message_structure_contracts`, `source_message_structure_contracts` | `MessageStructureContract`, `SourceMessageStructureContract` | Versioned parser definitions for structured messages and their binding to sources |

Settlements are not region rows: each settlement name is a `SETTLEMENT`
alias of its community, carrying its kind (city, town, village) and whether
it is the community centre. This is what the homonym tiers choose between.

## RAG

| Table | Entity | What a row is |
|---|---|---|
| `rag_experiences` | `RagExperience` | One captured or labeled message: canonical text, context representation, 384-dim `embedding` (HNSW cosine index), claim skeleton, location placeholders, resolved claims, quality, dataset split and cluster, version stamps, retraction stamp. Trigram GIN index on `canonical_text` |
| `rag_shadow_evaluations` | `RagShadowEvaluation` | Shadow retrieval of one run: neighbours, consensus, gate decision and reasons, reference claims, exact match, mismatch reasons, gate config hash, retrieval mode, corpus revision |
| `rag_corpus_state` | `RagCorpusState` | Singleton: corpus revision, inputs hash of the last startup bootstrap |
| `rag_worker_deferrals` | `RagWorkerDeferral` | Next attempt time of a failed capture or shadow evaluation, per run and stage |

See [rag.md](rag.md) for what these hold and how they are used.

## Supporting tables

| Table | Entity | What a row is |
|---|---|---|
| `unknown_term_candidates`, `unknown_term_observations` | `UnknownTermCandidate`, `UnknownTermObservation` | Terms the claim-linking LLM flagged as unrecognised in its answer (`unknownMentions`) (a hazard word, place or name the seeds do not know), with occurrence counts, predicted types and the runs they appeared in. Recorded and listed only (`GET /insights/unknown-terms`): there is no review, status or merge workflow, and nothing is learned from them automatically; a person extends the seed dictionaries instead. With AI disabled no claim-linking call runs and both tables stay empty |
| `installations` | `Installation` | An anonymous, device-scoped client installation (no account, no credentials): platform (`ANDROID` or `WINDOWS`), home and current community, state, location mode (`MANUAL`, `DETECT_ON_REQUEST`, `FOLLOW_LOCATION`) |
| `user_threat_preferences`, `user_official_alert_level_preferences`, `user_signal_kind_preferences` | `UserThreatPreference`, ... | Per-installation notification preferences, stored for the client and applied on the device (the server streams every event to every client) |
| `schema_migrations` | (TypeORM) | Applied migrations |

## Processing status of a raw message

`raw_messages.processing_status`: `PENDING` → `PROCESSING` → `PROCESSED`, or
`SKIPPED`, `MISSING_REPLY_CONTEXT` (a reply whose parent is not
stored yet; reconciled later), or `FAILED` with `retry_count` and
`next_retry_at` (exponential backoff from 15 seconds to 5 minutes; a failure
after a COMPLETED understanding run retries only the downstream part from
the stored run; a reply that was still waiting for its parent is understood
again).

## Aggregation

A THREAT signal joins the ACTIVE event of the same hazard type and geographic
identity, or opens a new one; an event stays joinable for as long as it is
ACTIVE (its hazard type's TTL decides when it becomes STALE, and a STALE
event is never joined). An END signal closes every ACTIVE or STALE event of
its identity (of its hazard type, when it names one) that started no later
than the END message was published. A START or UPDATE signal whose message
was published longer ago than its hazard type's TTL opens and joins nothing
(`aggregation_skipped_expired_published_at`).
`EventKeyBuilder` derives the identity from the signal's most specific region
(community, else state with optional district, else country). A state-wide
signal may join a community event of its state; a community signal never
joins a state-wide event. Writers serialise on PostgreSQL advisory locks
built from the same identity, so two signals that may join the same open
event always conflict: a community writer locks its community exclusively
and its state in shared mode, while a state or district writer, which may
join a community or district event of its state, locks the state
exclusively. Every user-visible
change increments `threat_events.version`, which the SSE event carries.

## Event state machine

`ThreatEvent.status` follows `src/threat/event-state-machine.ts`. Every
writer (aggregation, TTL expiration, retraction, official all-clear) asks the
machine whether a move is legal and builds its `WHERE status IN (...)` guard
from it; `event-state-machine.spec.ts` enumerates all 9 pairs of the three
statuses `ACTIVE`, `STALE` and `ENDED`.

```mermaid
stateDiagram-v2
  [*] --> ACTIVE: START / UPDATE signal
  ACTIVE --> ACTIVE: new evidence
  ACTIVE --> STALE: TTL expired
  ACTIVE --> ENDED: END signal, official all-clear,
reroute merge, last evidence retracted
  STALE --> STALE: in-place update (retraction recomputes confidence)
  STALE --> ENDED: END signal or retraction
  ENDED --> [*]
```

| From \ To | ACTIVE | STALE | ENDED |
|---|---|---|---|
| ACTIVE | yes (in place) | yes | yes |
| STALE | no | yes (in place) | yes |
| ENDED | no | no | no |

- A STALE event is never revived: a new signal opens a new event.
- ENDED is terminal (no update of any kind); `end_reason` is one of
  `EXPLICIT_SIGNAL`, `OFFICIAL_ALL_CLEAR`, `SOURCE_MESSAGE_EDITED`,
  `SOURCE_MESSAGE_DELETED`, `MERGED_REROUTE`, `REPROCESSED`.

Info events are simpler: `ACTIVE` until their horizon passes, then `EXPIRED`
(`InfoExpirationService`).

## Retraction

When a source edits a message so that its text changes, or deletes it, the
message's signals get `retracted_at` and a retraction reason. Events that lose
their last evidence end with `SOURCE_MESSAGE_EDITED` or
`SOURCE_MESSAGE_DELETED`; others get their confidence, last evidence time
(the latest remaining message's publication time) and movement direction
recomputed from the remaining evidence. An edited message is then understood
again. A message understood again for another reason (a failed-message retry,
a reprocess request, a reply whose parent changed) retracts its signals with
the reason `REPROCESSED`, and an event left without evidence ends with
`REPROCESSED`.

Two kinds of edit are not reprocessed. Many sources append a signature to
their posts (`-- Northfield Watch`), often in an edit seconds after posting;
`sources.signatures` (seed field `signatures`) lists them per source, and an
edit whose text differs from the stored one only by trailing signature lines
keeps the new text without retraction or reprocessing
(`source_message_signature_edit`). Deliveries of one message are handled one
after another, and an older version that arrives after a newer one does not
roll the text back (`message_older_version_ignored`).

A text-changing edit of a message that already has reply descendants is
frozen (`semantic_edit_operationally_frozen`): the stored text is updated,
but the message's signals are not retracted and it is not understood again,
because its replies were understood in the context of the original text.
A delete still retracts it.
