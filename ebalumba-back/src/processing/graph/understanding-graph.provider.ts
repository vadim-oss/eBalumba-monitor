import type { Provider } from '@nestjs/common';
import { UNDERSTANDING_NODES } from '../understanding-nodes';
import type { UnderstandingNodes } from './understanding-node-keys';
import { buildUnderstandingGraph } from './understanding.graph';

/** Injection token of the compiled understanding graph. */
export const UNDERSTANDING_GRAPH = Symbol('UNDERSTANDING_GRAPH');

/**
 * Compiles the understanding graph once over the injected nodes; every run
 * shares the compiled graph (it holds no per-run state).
 */
export const understandingGraphProvider: Provider = {
  provide: UNDERSTANDING_GRAPH,
  useFactory: (nodes: UnderstandingNodes) => buildUnderstandingGraph(nodes),
  inject: [UNDERSTANDING_NODES],
};
