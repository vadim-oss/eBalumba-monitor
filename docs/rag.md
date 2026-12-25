# Verified-experience RAG

Ebalumba learns from messages it has already understood. Every completed
understanding run is stored as an experience; reviewed experiences become
VERIFIED, and a new message whose nearest VERIFIED neighbours agree on what
such a message means is resolved locally, without an LLM call. Retrieval only
proposes; a deterministic gate decides. Code: `ebalumba-back/src/rag/`.

```mermaid
flowchart LR
  RUN[Completed understanding run] -->|capture| CAND[(CANDIDATE experience)]
  LAB[seeds/rag/labeled-messages.jsonl] -->|corpus bootstrap| VER[(VERIFIED)]
  LAB -->|holdout split| GOLD[(GOLDEN_HOLDOUT)]
  CAND -->|shadow evaluation| SH[(rag_shadow_evaluations)]
  VER -->|retrieval + gate| LR[Local RAG in the live graph]
  GOLD -->|rag:eval --golden| EV[docs/eval/latest.md]
  VER --> EV
```

## What an experience is

A row of `rag_experiences` holds, for one message:

- **Canonical text:** the normalised message with every place replaced by a
  hierarchical placeholder (below), so "tornado near Riverton" and "tornado
  near Oakridge" become the same text.
- **Context representation:** a JSON envelope of the canonical current
  message plus its reply ancestors in increasing depth (`context-envelope.ts`).
  This is what is embedded (384 dimensions, e5 `passage:` prefix; queries use
  `query:`).
- **Claim skeleton:** the shape of the resolved claims without ids, offsets
  or confidences: kind, action, hazard type, role, scope, movement direction,
  info horizon, location source, context relation and the placeholder each
  claim points at (`claim-skeleton.ts`). Neighbours must agree on it.
- **Location placeholders:** the mapping placeholder → region with its full
  administrative ancestry as metadata.
- **Resolved claims, message decision and class**, quality
  (`CANDIDATE`/`VERIFIED`/`REJECTED`), dataset split and cluster, and the
  version stamps listed below.

### Hierarchical placeholders

`hierarchical-placeholders.ts` names places by structure, not by name:

| Placeholder | Meaning |
|---|---|
| `STATE_<g>` | a mentioned state, group `g` |
| `DISTRICT_<g>_<k>`, `COMMUNITY_<g>_<k>`, `SETTLEMENT_<g>_<k>` | the `k`-th region of that type under state group `g` |
| `COUNTRY_<k>` | a mentioned country |
| `UNGROUPED_<k>` | a resolved region without a state ancestor |
| `UNRESOLVED_<k>` | an ambiguous or unplaceable mention |

Numbers follow first occurrence. The ancestry lives only in metadata, so a
decision learned for a community in one state transfers to a community in
another state, while "two places in the same state" and "two places in
different states" stay distinguishable.

### Version stamps

`rag.constants.ts` defines a version for each representation: canonicalizer,
context representation, skeleton, placeholder schema, embedding convention,
plus the embedding provider, model and dimensions. Retrieval and promotion
accept only rows whose stamps equal the running code, so a change to any
representation never mixes old and new rows in one neighbourhood. A changed
constant that is also a column default needs a migration (see
[CONTRIBUTING.md](../CONTRIBUTING.md#database-migrations)).

## Capture and shadow evaluation

`RagBackgroundWorker` (every `RAG_WORKER_INTERVAL_SEC`, batches of
`RAG_WORKER_BATCH_SIZE`) does two things for completed runs, off the request
path:

- **Capture** (`RAG_CAPTURE_ENABLED`): canonicalises the run, embeds it and
  stores a CANDIDATE experience. Every resolution path is captured (contract,
  deterministic, Local RAG, LLM, agent).
- **Shadow evaluation** (`RAG_SHADOW_RETRIEVAL_ENABLED`): for live captures
  only (labeled corpus rows, which carry a dataset row id, are left out), runs
  retrieval and the gate for the run exactly as the live path would and
  stores the result in `rag_shadow_evaluations`: neighbours, consensus, candidate claims, gate
  decision and reasons, the reference claims the run actually produced, exact
  match and mismatch reasons (action, type, location, role, direction,
  horizon, ...), the gate config hash and the retrieval mode. It never changes
  signals. `GET /api/v1/insights/rag/shadow-metrics` returns in-process
  counters (`RagShadowMetricsService`) for the evaluations this process has
  stored since it started; they reset on restart and are not read back from
  `rag_shadow_evaluations`.

A run whose capture or evaluation fails is retried after a fixed delay; the
retry time is stored in `rag_worker_deferrals`, so it survives restarts. A
shadow evaluation whose retrieval is unavailable (the embedding provider or
the database failed) stores nothing and is retried the same way; each such
attempt counts in the `unavailable` shadow metric.

## Local resolution and the gate

In the live graph, `localRag` runs after the deterministic steps and before
the LLM. `RagLocalResolutionService` builds the query from the run's
canonical context, retrieves a candidate window of VERIFIED neighbours
(`topK × 4`, capped at 50) and passes it through:

1. **Scope filters (in SQL):** quality VERIFIED, not retracted, not the
   golden holdout, from a current run (`superseded_at IS NULL`) of a message
   that is not SKIPPED, same embedding provider, model and dimensions,
   compatible version stamps, emoji scope of the source. In vector mode
   the k-NN step runs on the HNSW index over these filters and over-fetches
   (4 rows per requested hit, at most 1000, with `hnsw.ef_search` raised to
   match for the transaction); only then is one row per message kept (the
   newest), and the window is cut to its size.
2. **Integrity filter** (`neighbour-integrity-filter.ts`): drops neighbours
   whose stored experience fails structural validation; the first `topK`
   valid ones vote.
3. **Consensus gate** (`verified-consensus.ts`): neighbours at or above the
   similarity threshold (`RAG_AUTO_RESOLVE_THRESHOLD`) group by claim
   skeleton; the largest group must have
   at least `RAG_MIN_VERIFIED_NEIGHBORS` members, a share of at least
   `RAG_MIN_SKELETON_AGREEMENT` and a margin over every other skeleton.
4. **Claim transfer** (`claim-transfer/`): the consensus skeleton is mapped
   back onto the query's own placeholders, one `ClaimTransferStrategy` per
   location source (current message, reply ancestor, source default). Each
   claim must find its place in the query; an extra or unused place, a
   movement-direction conflict or an information window the query cannot
   reproduce rejects the whole message.

The result is all-or-nothing per message: `ACCEPTED_ACTIONABLE` (claims
applied, method `LOCAL_RAG`, the LLM is skipped), `ACCEPTED_NON_ACTIONABLE`
(an auto-ignore, which needs the stricter `RAG_AUTO_IGNORE_THRESHOLD`,
`RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS` distinct sources among the
agreeing neighbours, and class agreement), `REJECTED`
(with reasons such as `INSUFFICIENT_VERIFIED_NEIGHBORS`,
`SKELETON_DISAGREEMENT`, `BELOW_SIMILARITY_THRESHOLD`) or `UNAVAILABLE`.
Unresolved places block both accepted outcomes. Only with
`RAG_AUTO_RESOLVE_ENABLED=true` does an accepted result replace the LLM;
otherwise the decision is recorded only.

Live resolution, shadow evaluation and `rag:eval` share this one pure
decision (`local-resolution-core.ts`). Two rules in it are easy to miss:

- **Placeholder coverage.** Every query placeholder must carry a transferred
  claim (`UNUSED_LOC` otherwise), except a proven parent covered by a used
  descendant under strict VERIFIED usage consensus. The parent-usage veto
  (`PARENT_USAGE_CONFLICT`) is the only check that looks beyond the Top-K:
  any integrity-valid neighbour of the candidate window within the conflict
  margin that claims the parent vetoes the coverage.
- **Branch-specific blockers.** `UNRESOLVED_FRAGMENTS` and a source-emoji
  scope failure block both outcomes. A message with no place and no default
  region only skips the actionable branch (`ACTIONABLE_TARGET_MISSING`) and
  can still reach the strict auto-ignore.

### Gate configuration hash

`rag-gate-config.ts` builds the gate configuration (thresholds, neighbour
counts, agreement, `topK`, candidate window, evaluator version) in one place
for live resolution, shadow evaluation and the evaluators, and hashes it
(SHA-256 of a stable serialisation). Shadow evaluations store the hash, so
results under different gate settings are never compared. The background
worker evaluates each run once: its backlog takes only runs with no
`rag_shadow_evaluations` row, so a later change of gate settings, corpus
revision or evaluator version does not evaluate stored runs again. The
unique index on `rag_shadow_evaluations` covers the run, evaluator version,
corpus revision and gate config hash. Checks under other settings are the
manual `rag:shadow:replay` (recomputes the decision for captured runs with
the current settings and prints a report without writing rows) and
`rag:eval`.

## Promotion policy

VERIFIED rows come only from reviewed labels. Live captures stay CANDIDATE;
no code path promotes a row because a model or the gate agreed with it.
Promotion goes through `RagExperiencePromotionRepository`, which checks every
row with the integrity validator (`rag-experience-integrity.ts`: well-formed
claims, skeleton and placeholders, skeleton consistent with the claims,
every placeholder resolvable to its region, message-level label consistent)
and refuses the whole batch with `RagIntegrityViolationError` when one row
fails. A retracted experience is never promoted again; a corrected example
arrives as a new row. Every change to the corpus (a promotion batch, a
retraction) bumps the corpus revision (`rag_corpus_state`), which every
evaluation records.

## Corpus bootstrap

`ebalumba-back/seeds/rag/labeled-messages.jsonl` holds 141 reviewed English
messages over Arcadia (109 TRAIN, 32 GOLDEN_HOLDOUT), described in
`seeds/rag/README.md`. Labels name regions by seed code and the place
mention; the split is computed, not chosen: rows that are the same report
(paraphrases, reposts) share a cluster, reply links join clusters, and
`expectedCorpusSplits` holds out every fifth cluster in hash order (plus the
"nickname family" rows), so no holdout message has a twin in the corpus. The
seed consistency spec fails when a split was edited by hand.

`CorpusBootstrapService` turns the file into experiences without any LLM:
it runs the deterministic understanding nodes over each row, links the
labeled claims to the real extraction, plans the whole file first and refuses
it as a whole on any invalid row. New or changed rows are stored as raw
message, run and experience; TRAIN rows become VERIFIED and GOLDEN_HOLDOUT
rows stay CANDIDATE with the holdout split (never retrievable). It is
idempotent per row (fingerprint of run, canonical context and versions,
stored in the `source_dump_hash` slot of the row's dataset identity, since
the labeled file has no source dump); changed or removed rows are retracted.

It runs in two ways:

- at startup, as the last seed step (`RagCorpusStep`), skipped when the
  inputs hash (labeled file, seed catalogues, dataset and code versions)
  stored on `rag_corpus_state` is unchanged; off with
  `RAG_CORPUS_BOOTSTRAP_ON_BOOT=false`;
- by hand: `npm run rag:corpus:bootstrap [-- --file <jsonl>]`.

## Evaluation

`npm run rag:eval -- --golden` resolves every GOLDEN_HOLDOUT message against
the live VERIFIED corpus through the live path (shadow query, retrieval,
integrity filter, gate) and scores it against its label. No LLM is involved.
The report (`rag/dataset/eval-report*.ts`) contains coverage, precision on
accepted, exact-match accuracy, false END and missed-actionable counts, top-k
similarity before and after integrity filtering, slices by action, kind,
hazard type, scope, location source and reply, and gate rejection reasons.
The acceptance gate requires precision on accepted >= 99.5%, zero false END,
non-zero coverage, a reviewed golden set, a VERIFIED corpus and compatible
embeddings; the command exits 1 when it fails.

The committed report is [eval/latest.md](eval/latest.md); to refresh it, run

```bash
cd ebalumba-back
npm run rag:eval -- --golden --retrieval vector,hybrid --markdown ../docs/eval/latest.md
```

Current result (local e5 embeddings, 109 VERIFIED, 32 golden): both modes
PASS with 10 accepted (31.3% coverage), 100% precision on accepted, 0 false
END, 0 missed actionable; the other 22 go on to the LLM.

The precision criterion is judged on the accepted rows only, here 10 of the
32 golden rows. With so few rows the 99.5% threshold works as a zero-error
rule: a single wrong acceptance would score 90% and fail the gate. What the
sample shows is that none of the 10 messages the gate accepted was resolved
wrongly, and that the gate, the corpus and the embeddings still agree with the
reviewed labels after a change. What it cannot show is a 99.5% precision
rate on live traffic: 0 errors in 10 rows is still consistent, at 95%
confidence, with an error rate of about 26% on messages like these, and the
golden set covers only the Arcadia phrasings it was written from. More
golden rows, not a higher threshold, would narrow that bound.

Each report records the code revision from `CODE_REVISION`. CI stamps it by
running the golden evaluation with `--env CODE_REVISION=<commit sha>`; a run
without it, such as a local refresh of [eval/latest.md](eval/latest.md),
records `unknown`.

`rag:eval` writes `eval-report.json` (aggregates, gate rejection reasons,
thresholds, similarity quantiles, claim mismatch reasons, input limitations),
`eval-report.md` and `eval-details.jsonl` (one bounded line per golden row:
decision, reasons, top scores; no text or claims) under
`ebalumba-back/reports/rag-eval/` whatever the working directory (`--out`
chooses another folder, relative to the working directory).

Instead of `--golden`, `rag:eval` and `rag:eval:what-if` also take a labeled
dataset directory: `manifest.json` (dataset identity, embedding space,
`reviewed` flag, optional gate config) and `messages.jsonl` (one labeled,
embedded row per message), format in `src/rag/dataset/labeled-dataset.ts`.
Splits are cluster-based (`holdout-split.ts`), so a reply chain or a group
of duplicates never straddles the holdout and the corpus. Every VERIFIED or
golden row carries an explicit `messageDecision` and `messageClass`, never
derived from its claims; a row whose label is missing or `UNRESOLVED`, a
`NON_ACTIONABLE` row with claims, or an `ACTIONABLE` row whose class does not
match its claims is refused.

Related commands:

| Command | What it does |
|---|---|
| `npm run rag:eval:what-if -- --golden` | Scores alternative gate policies on an export of the live corpus |
| `npm run rag:shadow:replay` | Re-runs captured messages through live Local RAG against the current corpus; JSON report under `reports/` |
| `npm run rag:corpus:revalidate` | Read-only integrity and compatibility audit of the VERIFIED corpus; JSON report under `reports/` |

## Hybrid retrieval

`RAG_RETRIEVAL_MODE=vector` (default) is pgvector cosine k-NN over the HNSW
index, over-fetched and then reduced to the newest row per message (see
[the scope filters](#local-resolution-and-the-gate)). `hybrid` (`RagExperienceQueryRepository.searchHybrid`) adds a lexical
ranking: `pg_trgm` similarity of the canonical text (threshold 0.3, trigram
GIN index) over the same scope, fused with the cosine ranking by reciprocal
rank fusion (`reciprocal-rank-fusion.ts`, k = 60). Every hit keeps its cosine
similarity as its score, so the gate thresholds mean the same in both modes;
the mode only changes which rows fill the candidate window and their order.
Shadow evaluations record the mode, and `rag:eval --retrieval vector,hybrid`
compares both. On the current corpus hybrid retrieval changes the window of
some golden rows but no gate decision: the cosine threshold, not recall,
limits coverage.
