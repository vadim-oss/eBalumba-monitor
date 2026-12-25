import {
  Annotation,
  END,
  type LangGraphRunnableConfig,
  START,
  StateGraph,
} from '@langchain/langgraph';
import { runNode } from '../nodes/pipeline-node';
import type { ProcessingState } from '../state/processing-state';
import {
  UNDERSTANDING_NODE_KEYS,
  type UnderstandingNodeKey,
  type UnderstandingNodes,
} from './understanding-node-keys';
import {
  routeAfterClassification,
  routeAfterFinalization,
  routeAfterLocalRag,
} from './understanding-routes';

/**
 * Graph state: one channel holding the whole `ProcessingState`. Every node
 * returns a new state object (a changed clone of its input), so the reducer
 * keeps the latest one.
 */
export const UnderstandingGraphState = Annotation.Root({
  state: Annotation<ProcessingState>({
    reducer: (_current: ProcessingState, next: ProcessingState) => next,
  }),
});

type GraphValue = typeof UnderstandingGraphState.State;
type GraphUpdate = typeof UnderstandingGraphState.Update;

/**
 * Observer of one graph run, passed per invocation under
 * `configurable[UNDERSTANDING_GRAPH_LISTENER]`, so the compiled graph stays
 * shared and free of logging concerns.
 */
export interface UnderstandingGraphListener {
  /** A visited node's own precondition (`shouldRun`) said no. */
  nodeSkipped(event: {
    node: string;
    reason: string;
    state: ProcessingState;
  }): void;
  /** A conditional edge chose `route` after node `from`. */
  routed(event: {
    from: UnderstandingNodeKey;
    route: string;
    state: ProcessingState;
  }): void;
}

export const UNDERSTANDING_GRAPH_LISTENER = 'understandingGraphListener';

/**
 * The graph has no cycle and runs one node per step, so a run takes at most
 * one step per node (the longest path visits every node once) plus the step
 * that writes the input. An edge change that introduces a loop fails fast
 * with `GraphRecursionError`.
 */
export const UNDERSTANDING_RECURSION_LIMIT = UNDERSTANDING_NODE_KEYS.length + 1;

/**
 * The understanding pipeline as a LangGraph `StateGraph`:
 *
 * ```
 * START → normalize → semantics → loadReplyContext
 * loadReplyContext → extract → lookupAliases → resolveLocation
 *   → matchContract → linkClaims → auditContract
 * auditContract ─contractFinalized / deterministicFinalized→ classify
 *               | ─ambiguityOnly→ ambiguityAgent | ─open→ localRag
 * localRag ─localRagAccepted→ classify | ─needsLlm→ llmClaimLinking
 * llmClaimLinking → classify
 * classify ─ambiguous→ ambiguityAgent | ─settled→ confidence
 * ambiguityAgent → confidence → validate → END
 * ```
 *
 * Routing lives in the conditional edges (`understanding-routes.ts`): a
 * message finalized by a trusted contract or by
 * the deterministic claim gate skips Local RAG and the LLM; a message the
 * gate rejected only for a top-tier tie goes straight to the ambiguity agent
 * (which also classifies it); an accepted Local RAG result skips the LLM;
 * only a genuine top-tier location tie reaches the ambiguity agent. The
 * nodes share these checks with the routes (`retrievalSkipReason`,
 * `decidedByLocalRagReason`, `ambiguityAgentSkipReason`) in their
 * `shouldRun` (`localRag`, the first guards of `llmClaimLinking`,
 * `ambiguityAgent`) only as a safety net for calling a node on its own;
 * inside the graph they never fire because the edge has already routed
 * around the node.
 *
 * The `shouldRun` guards that do fire in the graph are node-internal
 * preconditions, "this node has nothing to do for this state", not paths:
 * `loadReplyContext` (not a reply), `llmClaimLinking` (claims complete
 * without the LLM), `classify` (already decided, by the LLM or Local RAG) and
 * `confidence` (Local RAG claims carry their own confidences). Skips that
 * record something on the state (AI disabled, message too old for the LLM,
 * auto-resolve off) stay inside `execute`.
 *
 * Nodes are thin closures over the injected `PipelineNode`s: each gets a
 * `clone()` of the state, so no node can change what an earlier step
 * recorded. Each visited node's wall time (skipped ones included) is
 * appended to `state.timing` under its graph key; the run record stores it.
 * No checkpointer: a run is one in-memory pass; persistence is the caller's
 * job.
 */
export function buildUnderstandingGraph(nodes: UnderstandingNodes) {
  const actions = Object.fromEntries(
    UNDERSTANDING_NODE_KEYS.map((key) => [key, graphNode(key, nodes[key])]),
  ) as Record<UnderstandingNodeKey, ReturnType<typeof graphNode>>;

  return new StateGraph(UnderstandingGraphState)
    .addNode(actions)
    .addEdge(START, 'normalize')
    .addEdge('normalize', 'semantics')
    .addEdge('semantics', 'loadReplyContext')
    .addEdge('loadReplyContext', 'extract')
    .addEdge('extract', 'lookupAliases')
    .addEdge('lookupAliases', 'resolveLocation')
    .addEdge('resolveLocation', 'matchContract')
    .addEdge('matchContract', 'linkClaims')
    .addEdge('linkClaims', 'auditContract')
    .addConditionalEdges(
      'auditContract',
      router('auditContract', routeAfterFinalization),
      {
        contractFinalized: 'classify',
        deterministicFinalized: 'classify',
        ambiguityOnly: 'ambiguityAgent',
        open: 'localRag',
      },
    )
    .addConditionalEdges('localRag', router('localRag', routeAfterLocalRag), {
      localRagAccepted: 'classify',
      needsLlm: 'llmClaimLinking',
    })
    .addEdge('llmClaimLinking', 'classify')
    .addConditionalEdges(
      'classify',
      router('classify', routeAfterClassification),
      { ambiguous: 'ambiguityAgent', settled: 'confidence' },
    )
    .addEdge('ambiguityAgent', 'confidence')
    .addEdge('confidence', 'validate')
    .addEdge('validate', END)
    .compile({ name: 'understanding' });
}

export type UnderstandingGraph = ReturnType<typeof buildUnderstandingGraph>;

function graphNode(
  key: UnderstandingNodeKey,
  node: UnderstandingNodes[UnderstandingNodeKey],
) {
  return async (
    { state }: GraphValue,
    config?: LangGraphRunnableConfig,
  ): Promise<GraphUpdate> => {
    const startedAt = performance.now();
    const next = await runNode(node, state.clone(), (reason) =>
      listenerOf(config)?.nodeSkipped({ node: node.name, reason, state }),
    );
    next.timing.nodeDurations.push({
      node: key,
      ms: Math.round((performance.now() - startedAt) * 10) / 10,
    });
    return { state: next };
  };
}

function router<R extends string>(
  from: UnderstandingNodeKey,
  decide: (state: ProcessingState) => R,
) {
  return ({ state }: GraphValue, config?: LangGraphRunnableConfig): R => {
    const route = decide(state);
    listenerOf(config)?.routed({ from, route, state });
    return route;
  };
}

function listenerOf(
  config: LangGraphRunnableConfig | undefined,
): UnderstandingGraphListener | undefined {
  const candidate: unknown =
    config?.configurable?.[UNDERSTANDING_GRAPH_LISTENER];
  return isListener(candidate) ? candidate : undefined;
}

function isListener(value: unknown): value is UnderstandingGraphListener {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<UnderstandingGraphListener>).nodeSkipped ===
      'function' &&
    typeof (value as Partial<UnderstandingGraphListener>).routed === 'function'
  );
}
