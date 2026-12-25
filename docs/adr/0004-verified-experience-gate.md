# ADR 0004: A verified-experience gate in front of retrieval

Status: accepted

## Context

Similar messages usually mean similar things, so past decisions can replace
an LLM call. But nearest neighbours by embedding are only similar, not
equivalent: "tornado over" and "tornado spotted" are close in vector space
and opposite in meaning. A retrieved neighbour that is wrong, or that was
itself decided wrongly, must not turn into a live signal.

## Decision

- Only VERIFIED experiences can influence a live decision, and VERIFIED rows
  come only from reviewed labels (the labeled corpus). Captured live runs stay
  CANDIDATE; no model or gate result promotes a row. Promotion checks every
  row with the integrity validator and refuses the whole batch on one failure.
- Places are replaced by hierarchical placeholders, so a decision transfers
  between regions by structure, not by name.
- A deterministic gate decides: neighbours above a cosine threshold must
  agree on the claim skeleton (enough of them, with a margin over any other
  skeleton), every claim must map onto the query's own places, and the
  result is all-or-nothing per message.
- Every run is evaluated in shadow mode, and a golden holdout split by
  cluster measures the gate (precision on accepted >= 99.5%, zero false END)
  before the gate is trusted (`RAG_AUTO_RESOLVE_ENABLED`).

## Consequences

- Coverage is deliberately low (10 of 32 golden messages on the current
  corpus) and precision high (100%, no false END); the rest goes to the LLM.
- Growing coverage means reviewing more labels, not loosening the gate.
- Representations carry version stamps; a change to canonicalisation,
  skeleton or embedding excludes old rows until they are re-stored.
- See [rag.md](../rag.md) and [eval/latest.md](../eval/latest.md).
