import type { PipelineNode } from '../nodes/pipeline-node';

/**
 * Node keys of the understanding graph, in the order of its longest path:
 * deterministic steps first, the contract and the deterministic claim gate
 * next, then Local RAG, then the LLM, then the ambiguity agent (after Local
 * RAG, so its selections are POST_LOCAL_RAG), confidence and validation
 * last. Which of them a message visits is decided by the conditional edges in
 * `understanding.graph.ts`. Kept free of node implementations so the graph
 * can be built without Nest (diagram command, routing specs).
 */
export const UNDERSTANDING_NODE_KEYS = [
  'normalize',
  'semantics',
  'loadReplyContext',
  'extract',
  'lookupAliases',
  'resolveLocation',
  'matchContract',
  'linkClaims',
  'auditContract',
  'localRag',
  'llmClaimLinking',
  'classify',
  'ambiguityAgent',
  'confidence',
  'validate',
] as const;

export type UnderstandingNodeKey = (typeof UNDERSTANDING_NODE_KEYS)[number];

/** One `PipelineNode` per graph node. */
export type UnderstandingNodes = Readonly<
  Record<UnderstandingNodeKey, PipelineNode>
>;
