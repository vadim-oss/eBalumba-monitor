# ADR 0001: Deterministic first, the LLM last

Status: accepted

## Context

Hazard reports arrive as short free text, often from sources that repeat
the same formats. Every message has to be understood within seconds, the
same message must always give the same result, and a wrong END or a wrong
place is worse than a late answer. LLM calls cost money and latency, can
time out or be rate-limited, and their answers vary between versions.

## Decision

Each message goes through the cheapest step that can decide it, in a fixed
order: detection rules and aliases, trusted structure contracts for official
sources, the deterministic claim gate, Local RAG over verified experience,
one structured LLM call, and the tool-calling agent only for a genuine
place-name tie (see [ai-pipeline.md](../ai-pipeline.md)). Every path produces
the same Zod-validated `ResolvedClaim` contract. Confidence is computed by
code from source weight and resolution confidences; a model never sets it.

## Consequences

- With `AI_ENABLED=false` the system still works: contracts, the
  deterministic gate and Local RAG resolve what they can, the rest is stored
  as unresolved.
- The share of messages that need the LLM is measurable
  (`GET /insights/pipeline`) and should fall as rules, aliases and the
  verified corpus grow.
- Every deterministic step needs its own refusal reasons and tests; the gate
  has to be conservative, so some easy messages still reach the LLM.
- A wrong deterministic rule is wrong every time; rules and dictionaries are
  reviewed seed data, covered by the seed consistency spec.
