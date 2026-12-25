# Labeled RAG corpus

`labeled-messages.jsonl` is the reviewed set of English messages over Arcadia that becomes the verified-experience corpus and its golden holdout. The last seed step stores it at startup whenever it (or the seed catalogues and code versions it is stored under) changed since the last stored run; `npm run rag:corpus:bootstrap` does the same by hand on a migrated and seeded database, and `npm run rag:eval -- --golden` evaluates the holdout against it. Every row is cross-checked by `src/database/seed/seed-dir.consistency.spec.ts`.

## `labeled-messages.jsonl`

One JSON object per line:

| Field | Meaning |
|---|---|
| `id` | Stable row id (`[a-z0-9-]`); also the message id under the row's dataset source. |
| `sourceExternalId` | A seeded source from `../sources.json`; its trust weight and default region apply as they do live. |
| `text`, `publishedAt` | The message as it arrived. |
| `replyTo` | Row id of the message this one replies to (same source, earlier in the file), or `null`. |
| `label` | `{ messageDecision, messageClass, claims }`, the reviewed understanding (see below). |
| `split` | `TRAIN` (stored VERIFIED, retrievable) or `GOLDEN_HOLDOUT` (stored for evaluation only, never retrievable). |
| `cluster` | Rows that are the same report (paraphrases, reposts) share a cluster; a reply always shares its parent's split. |
| `family`, `familyRole` | Only the four `nickname-holdout` rows ("the Beast", see `src/rag/dataset/golden-families.ts`). |

A labeled claim is written the way a reviewer states it: `{ kind, action, threatType, region, mention, locationSource?, contextRelation?, replyDepth?, movementDirection?, infoHorizon?, earliestMinutes?, latestMinutes? }`, with `region` a seed region code (a community, state or the country; settlements belong to their community) and `mention` the place name as the text has it (`null` for `DEFAULT` claims, which take the source's default region). A claim always targets its place: in a route message (`from Westhaven via Highmoor toward Lakeshire`) the claim names the destination, and the origin and via places stay context. `locationSource: REPLY` reads the place from the replied message, with `contextRelation` `CONTINUATION` or `ADDITIONAL_THREAT`; `REROUTE` names a new place in the reply itself. The label schema (`src/rag/corpus/labeled-message.ts`) also accepts `replyDepth` (default 1, the direct parent) and `movementDirection`; no row in this file sets either.

## How the bootstrap reads it

- Every row runs through the deterministic front of the understanding graph (normalisation, reply context from the earlier rows, rule extraction, alias lookup, location resolution); no contract, Local RAG, LLM or agent runs.
- The label is linked against that extraction by the dataset label validation, the checks live claim linking applies to a model answer: a region the message does not mention, a VIA/ORIGIN place as the target, a missing reply ancestor or a decision that disagrees with its claims refuses the file.
- The whole file is planned and validated before anything is written: any invalid row refuses the whole file and nothing is written.
- Each new or changed row is then canonicalized exactly as RAG capture does (hierarchical placeholders, claim skeleton), embedded with the configured embedding provider (`AI_EMBEDDING_PROVIDER`, the local model by default) and stored, and every row's quality is applied through the verified promotion policy. Storage is per row, in its own transactions, not one transaction for the file: a storage failure (an unavailable embedding provider, a lost connection) leaves the rows before it stored as CANDIDATE without a quality, and the next run stores the rest and applies every quality.
- Re-running is idempotent: unchanged rows stay as they are, a changed row gets a new run and experience (the old one is retracted), a removed row is retracted.

## Weather talk or threat

A message is a `THREAT` (ACTIONABLE) when it reports a hazard at a place or gives a protective instruction; it is `WEATHER` talk (NON_ACTIONABLE, no claims) when it only comments on conditions. For a severe phenomenon (tornado, large hail, strong winds, lightning strikes, a storm cell on a route) the report alone is a threat. For an ordinary storm, the warning or instruction decides:

| Text | Class | Why |
|---|---|---|
| `Thunderstorm overhead, stay indoors` | THREAT | the instruction `stay indoors` |
| `Southport, a beast of a thunderstorm outside right now` | WEATHER | a comment on the weather, no warning or instruction |
| `Power cuts are possible because that beast of a storm hit the lines` | WEATHER | names a possible consequence, but no hazard claim and no advisory with a horizon, so not INFO either |
| `Lovely sunny afternoon in Bayside` | WEATHER | ordinary conditions |

## The split is computed, not chosen

`split` must equal the cluster-based holdout split (`expectedCorpusSplits` in `src/rag/corpus/corpus-split.ts`): clusters, joined through reply links, are ordered by a hash of their row ids and every fifth cluster is held out; the nickname family is always held out. Neither the file order nor the row names pick the holdout, and the consistency spec fails when a split was edited by hand. After adding rows, recompute the splits with `expectedCorpusSplits` and keep the result.

## Coverage

141 messages from the four seeded sources: hazard reports for every family (storm sub-types, floods, wildfire, hazmat, outages, road incidents), all-clears (`END`), updates, route messages with origin, via and destination places (the claim targets the destination), reply chains (additional threat at the same place, continuation, reroute, all-clear by reply), source-default locations, multi-claim and mixed-action messages, informational items with short- and long-lived horizons (including country-wide advisories), relay-only official-alert lines and other non-actionable chatter (advertisements, weather talk, service notices, news), homonyms narrowed by a district qualifier (`Millbrook`, `Riverton`) and the nickname family.
