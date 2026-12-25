import type { ProcessingState } from '../state/processing-state';

/**
 * One step of the understanding pipeline. `shouldRun` holds the node's pure
 * guards (no state changes, no I/O), so a runner or a graph can decide
 * routing without executing the node; `execute` does the work and returns the
 * state it changed. Checks that record something on the state when they skip
 * (AI disabled, message too old for the LLM) stay inside `execute`.
 */
export interface PipelineNode {
  readonly name: string;
  shouldRun(state: ProcessingState): boolean;
  execute(state: ProcessingState): Promise<ProcessingState>;
  /** Why `shouldRun` is false for this state; null when the node runs. */
  skipReason?(state: ProcessingState): string | null;
}

/**
 * Base for nodes whose guards are written once as `skipReason`: the node runs
 * exactly when there is no reason to skip it. Nodes without guards keep the
 * default and always run.
 */
export abstract class PipelineNodeBase implements PipelineNode {
  abstract readonly name: string;

  abstract execute(state: ProcessingState): Promise<ProcessingState>;

  skipReason(_state: ProcessingState): string | null {
    return null;
  }

  shouldRun(state: ProcessingState): boolean {
    return this.skipReason(state) === null;
  }
}

export const UNSPECIFIED_SKIP_REASON = 'shouldRun returned false';

/**
 * Runs `node` when its guards allow it; otherwise reports the skip reason to
 * `onSkip` and returns the state unchanged.
 */
export async function runNode(
  node: PipelineNode,
  state: ProcessingState,
  onSkip?: (reason: string) => void,
): Promise<ProcessingState> {
  if (node.shouldRun(state)) {
    return node.execute(state);
  }
  onSkip?.(node.skipReason?.(state) ?? UNSPECIFIED_SKIP_REASON);
  return state;
}
