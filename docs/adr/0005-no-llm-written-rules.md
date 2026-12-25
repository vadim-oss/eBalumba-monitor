# ADR 0005: The LLM never writes rules, aliases or verified experience

Status: accepted

## Context

The deterministic steps (detection rules, location aliases, structure
contracts, verified experience) decide most messages without a model and are
trusted without further checks. An LLM can propose plausible new aliases or
keywords from what it sees, and an LLM decision could be fed back as a
training example. Either would let one model mistake, or one crafted
message, become a permanent trusted rule that applies to every later message.

## Decision

Nothing a model produces is written into a trusted table:

- detection rules, aliases, contracts and sources come only from the seed
  files in `ebalumba-back/seeds/`, reviewed like code;
- the LLM's output is a `ResolvedClaim` for one message, validated by Zod and
  limited to the regions offered to it; the agent's choice must be one of the
  tied candidates;
- captured runs, including LLM-resolved ones, stay CANDIDATE experiences;
  only reviewed labels become VERIFIED;
- terms the claim-linking LLM reports as unrecognised (`unknownMentions`
  in its answer; deterministic extraction reports none) are recorded
  (`GET /insights/unknown-terms`) for a person to review, never applied.
  With AI disabled no claim-linking call runs, so the unknown-terms insights
  stay empty.

## Consequences

- The trusted layer changes only through reviewed commits, so its behaviour
  is reproducible and covered by specs.
- Learning is slower: a new nickname or phrasing keeps going to the LLM until
  someone adds it to the seeds or the labeled corpus.
- Prompt injection inside a message can affect at most that message's own
  answer, which still has to pass the schema and region checks.
