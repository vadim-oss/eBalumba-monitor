# ADR 0003: LangGraph for the understanding pipeline

Status: accepted

## Context

The understanding pipeline has fifteen steps with conditional paths (a
duplicate never reaches it: ingestion drops it first): a finalised message
skips RAG and the LLM, an accepted Local RAG result skips the LLM, a
place-name tie goes to an agent. Written as
a sequential runner, those paths hide in skip guards inside the nodes, and
nothing shows the whole flow. The LLM calls and the agent already run on
LangChain, whose callbacks carry tracing.

## Decision

Model the pipeline as a LangGraph `StateGraph` over one `ProcessingState`
channel (`src/processing/graph/understanding.graph.ts`). Nodes are thin
wrappers around injected `PipelineNode` services; every conditional edge is a
pure route function (`understanding-routes.ts`). The graph is compiled once
and invoked per message with run name, tags and metadata. The ambiguity
agent is a LangGraph ReAct loop built with `createAgent`.

## Consequences

- The routing is explicit, unit-tested with stub nodes, and drawn from the
  compiled graph into [understanding-graph.md](../understanding-graph.md); a
  spec fails when the drawing is out of date.
- One LangSmith trace per message shows every node and the model calls inside
  it, with no tracing code in the pipeline.
- Node services stay plain Nest providers, testable without LangGraph.
- LangGraph adds about a millisecond per node step, negligible next to the
  database and model calls.
- The graph is acyclic on purpose; a loop (for example re-asking the LLM)
  would need an explicit recursion budget.
