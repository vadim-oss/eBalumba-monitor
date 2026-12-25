# RAG golden evaluation

Evaluated 32 GOLDEN_HOLDOUT messages against the live PostgreSQL corpus (109 VERIFIED experiences) with retrieval `vector` and `hybrid`, no LLM. Reproduce with `npm run rag:eval -- --golden --retrieval vector,hybrid`.

## Retrieval comparison

| Metric | `vector` | `hybrid` |
|---|---:|---:|
| Acceptance gate | PASS | PASS |
| Accepted by the gate (coverage) | 10 (31.3%) | 10 (31.3%) |
| Precision on accepted | 100.0% | 100.0% |
| Exact-match accuracy over all golden | 10 / 32 | 10 / 32 |
| False END | 0 | 0 |
| Missed actionable | 0 | 0 |
| Sent on to the LLM | 22 (68.8%) | 22 (68.8%) |
| Median top-1 cosine similarity (raw) | 0.9578 | 0.9578 |

The gate thresholds are cosine-similarity thresholds in every mode: hybrid retrieval only changes which VERIFIED rows fill the candidate window and their order (reciprocal rank fusion, k = 60, of the cosine and `pg_trgm` rankings); each neighbour still reaches the gate with its cosine similarity.

## Retrieval `vector`

### Headline

| Metric | Value |
|---|---:|
| Golden messages | 32 |
| Accepted by the gate (coverage) | 10 (31.3%) |
| Precision on accepted | 100.0% |
| Exact-match accuracy over all golden | 10 / 32 (31.3%) |
| False END | 0 |
| Missed actionable (accepted as non-actionable) | 0 |
| Sent on to the LLM (rejected by the gate) | 22 (68.8%) |

### Acceptance gate: PASS

| Criterion | Result | Value |
|---|---|---|
| Precision on accepted >= 99.5% | PASS | 100.0% |
| Zero false END | PASS | 0 |
| Non-zero coverage | PASS | 10 accepted |
| Reviewed golden set | PASS | 32 rows |
| VERIFIED corpus present | PASS | 109 rows |
| Compatible embeddings | PASS | Xenova/multilingual-e5-small |

### Gate decisions

| Decision | Count |
|---|---:|
| ACCEPTED_ACTIONABLE | 10 |
| REJECTED | 22 |

Accepted actionable 10, accepted non-actionable 0 (correct 0, class mismatch 0).

### Claim mismatches of accepted actionable rows

None.

### Top-k similarity

Actionable threshold 0.95, ignore threshold 0.98.

Before integrity filtering (raw retrieval):

| Neighbour | Queries | Min | Median | P90 | Max | >= threshold |
|---|---:|---:|---:|---:|---:|---:|
| top-1 | 32 | 0.8570 | 0.9578 | 0.9656 | 0.9702 | 20 |
| top-3 | 32 | 0.8475 | 0.9370 | 0.9635 | 0.9702 | 11 |
| top-5 | 32 | 0.8451 | 0.9181 | 0.9629 | 0.9641 | 5 |

After integrity filtering (the neighbours that voted):

| Neighbour | Queries | Min | Median | P90 | Max | >= threshold |
|---|---:|---:|---:|---:|---:|---:|
| top-1 | 32 | 0.8570 | 0.9578 | 0.9656 | 0.9702 | 20 |
| top-3 | 32 | 0.8475 | 0.9370 | 0.9635 | 0.9702 | 11 |
| top-5 | 32 | 0.8451 | 0.9181 | 0.9629 | 0.9641 | 5 |

Integrity filter: 0 of 640 neighbours removed in 0 queries (candidate window 20, exhausted 0 times).

### Slices

A row counts once per distinct value of its reference claims; rows without claims are `NONE`. Exact = correct decision with exactly matching claims.

| Dimension | Value | Golden | Accepted | Exact |
|---|---|---:|---:|---:|
| action | END | 6 | 0 | 0 |
| action | NONE | 8 | 0 | 0 |
| action | START | 16 | 10 | 10 |
| action | UPDATE | 3 | 0 | 0 |
| kind | NONE | 8 | 0 | 0 |
| kind | THREAT | 24 | 10 | 10 |
| threatType | FLOOD_FLASH | 6 | 4 | 4 |
| threatType | NONE | 8 | 0 | 0 |
| threatType | OUTAGE | 4 | 1 | 1 |
| threatType | STORM | 3 | 0 | 0 |
| threatType | STORM_TORNADO | 6 | 1 | 1 |
| threatType | STORM_WIND | 1 | 1 | 1 |
| threatType | WILDFIRE | 4 | 3 | 3 |
| scope | COMMUNITY | 23 | 10 | 10 |
| scope | NONE | 8 | 0 | 0 |
| scope | STATE | 1 | 0 | 0 |
| locationSource | CURRENT | 22 | 10 | 10 |
| locationSource | DEFAULT | 1 | 0 | 0 |
| locationSource | NONE | 8 | 0 | 0 |
| locationSource | REPLY | 1 | 0 | 0 |
| reply | REPLY | 2 | 0 | 0 |
| reply | STANDALONE | 30 | 10 | 10 |

Nickname family ("the Beast"):

| Role | Measure | Value |
|---|---|---:|
| positive | recall (LLM fallback) | 0/1 (1) |
| weather | false positives | 0/1 |
| advertisement | false positives | 0/1 |
| weather_infra | false positives | 0/1 |
| all four | unknown-term spans exact | 4/4 |

### Gate rejection reasons

| Reason | Count |
|---|---:|
| INSUFFICIENT_VERIFIED_NEIGHBORS | 22 |
| SKELETON_DISAGREEMENT | 15 |
| BELOW_SIMILARITY_THRESHOLD | 12 |
| CONFLICTING_ACTIONABLE | 8 |
| UNUSED_LOC | 5 |
| EXTRA_LOC | 4 |
| CONFLICTING_SKELETON | 1 |
| MOVEMENT_DIRECTION_CONFLICT | 1 |

### Configuration

- Gate: similarity >= 0.95, at least 3 agreeing VERIFIED neighbours, skeleton agreement 1, top-k 5, candidate window 20; non-actionable: similarity >= 0.98, 3 neighbours from distinct sources.
- Embeddings: `Xenova/multilingual-e5-small` (e5-passage-query-v1); retrieval `vector`.
- Evaluator version 6, corpus revision 2, dataset `arcadia-labeled-messages`, code revision `unknown`.
- Evaluation inputs: queries are rebuilt from the stored run snapshots exactly as shadow evaluation builds them; locations selected after Local RAG (ambiguity agent) are read as unresolved, as live saw them.

## Retrieval `hybrid`

### Headline

| Metric | Value |
|---|---:|
| Golden messages | 32 |
| Accepted by the gate (coverage) | 10 (31.3%) |
| Precision on accepted | 100.0% |
| Exact-match accuracy over all golden | 10 / 32 (31.3%) |
| False END | 0 |
| Missed actionable (accepted as non-actionable) | 0 |
| Sent on to the LLM (rejected by the gate) | 22 (68.8%) |

### Acceptance gate: PASS

| Criterion | Result | Value |
|---|---|---|
| Precision on accepted >= 99.5% | PASS | 100.0% |
| Zero false END | PASS | 0 |
| Non-zero coverage | PASS | 10 accepted |
| Reviewed golden set | PASS | 32 rows |
| VERIFIED corpus present | PASS | 109 rows |
| Compatible embeddings | PASS | Xenova/multilingual-e5-small |

### Gate decisions

| Decision | Count |
|---|---:|
| ACCEPTED_ACTIONABLE | 10 |
| REJECTED | 22 |

Accepted actionable 10, accepted non-actionable 0 (correct 0, class mismatch 0).

### Claim mismatches of accepted actionable rows

None.

### Top-k similarity

Actionable threshold 0.95, ignore threshold 0.98.

Before integrity filtering (raw retrieval):

| Neighbour | Queries | Min | Median | P90 | Max | >= threshold |
|---|---:|---:|---:|---:|---:|---:|
| top-1 | 32 | 0.8570 | 0.9578 | 0.9656 | 0.9702 | 20 |
| top-3 | 32 | 0.8475 | 0.9364 | 0.9635 | 0.9702 | 11 |
| top-5 | 32 | 0.8451 | 0.9141 | 0.9629 | 0.9641 | 5 |

After integrity filtering (the neighbours that voted):

| Neighbour | Queries | Min | Median | P90 | Max | >= threshold |
|---|---:|---:|---:|---:|---:|---:|
| top-1 | 32 | 0.8570 | 0.9578 | 0.9656 | 0.9702 | 20 |
| top-3 | 32 | 0.8475 | 0.9364 | 0.9635 | 0.9702 | 11 |
| top-5 | 32 | 0.8451 | 0.9141 | 0.9629 | 0.9641 | 5 |

Integrity filter: 0 of 640 neighbours removed in 0 queries (candidate window 20, exhausted 0 times).

### Slices

A row counts once per distinct value of its reference claims; rows without claims are `NONE`. Exact = correct decision with exactly matching claims.

| Dimension | Value | Golden | Accepted | Exact |
|---|---|---:|---:|---:|
| action | END | 6 | 0 | 0 |
| action | NONE | 8 | 0 | 0 |
| action | START | 16 | 10 | 10 |
| action | UPDATE | 3 | 0 | 0 |
| kind | NONE | 8 | 0 | 0 |
| kind | THREAT | 24 | 10 | 10 |
| threatType | FLOOD_FLASH | 6 | 4 | 4 |
| threatType | NONE | 8 | 0 | 0 |
| threatType | OUTAGE | 4 | 1 | 1 |
| threatType | STORM | 3 | 0 | 0 |
| threatType | STORM_TORNADO | 6 | 1 | 1 |
| threatType | STORM_WIND | 1 | 1 | 1 |
| threatType | WILDFIRE | 4 | 3 | 3 |
| scope | COMMUNITY | 23 | 10 | 10 |
| scope | NONE | 8 | 0 | 0 |
| scope | STATE | 1 | 0 | 0 |
| locationSource | CURRENT | 22 | 10 | 10 |
| locationSource | DEFAULT | 1 | 0 | 0 |
| locationSource | NONE | 8 | 0 | 0 |
| locationSource | REPLY | 1 | 0 | 0 |
| reply | REPLY | 2 | 0 | 0 |
| reply | STANDALONE | 30 | 10 | 10 |

Nickname family ("the Beast"):

| Role | Measure | Value |
|---|---|---:|
| positive | recall (LLM fallback) | 0/1 (1) |
| weather | false positives | 0/1 |
| advertisement | false positives | 0/1 |
| weather_infra | false positives | 0/1 |
| all four | unknown-term spans exact | 4/4 |

### Gate rejection reasons

| Reason | Count |
|---|---:|
| INSUFFICIENT_VERIFIED_NEIGHBORS | 22 |
| SKELETON_DISAGREEMENT | 15 |
| BELOW_SIMILARITY_THRESHOLD | 12 |
| CONFLICTING_ACTIONABLE | 8 |
| UNUSED_LOC | 5 |
| EXTRA_LOC | 4 |
| CONFLICTING_SKELETON | 1 |
| MOVEMENT_DIRECTION_CONFLICT | 1 |

### Configuration

- Gate: similarity >= 0.95, at least 3 agreeing VERIFIED neighbours, skeleton agreement 1, top-k 5, candidate window 20; non-actionable: similarity >= 0.98, 3 neighbours from distinct sources.
- Embeddings: `Xenova/multilingual-e5-small` (e5-passage-query-v1); retrieval `hybrid`.
- Evaluator version 6, corpus revision 2, dataset `arcadia-labeled-messages`, code revision `unknown`.
- Evaluation inputs: queries are rebuilt from the stored run snapshots exactly as shadow evaluation builds them; locations selected after Local RAG (ambiguity agent) are read as unresolved, as live saw them.
