import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../state/processing-state';
import {
  type PipelineNode,
  PipelineNodeBase,
  UNSPECIFIED_SKIP_REASON,
  runNode,
} from './pipeline-node';

class FlagNode extends PipelineNodeBase {
  readonly name = 'flag';
  readonly execute = jest.fn((state: ProcessingState) => {
    state.claims.needLlm = true;
    return Promise.resolve(state);
  });

  skipReason(state: ProcessingState): string | null {
    return state.message.sourceIsOfficial ? 'official source' : null;
  }
}

class PlainNode extends PipelineNodeBase {
  readonly name = 'plain';

  execute(state: ProcessingState): Promise<ProcessingState> {
    return Promise.resolve(state);
  }
}

function state(): ProcessingState {
  return new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage);
}

describe('runNode', () => {
  it('executes a node whose guards allow it', async () => {
    const node = new FlagNode();
    const onSkip = jest.fn();

    const result = await runNode(node, state(), onSkip);

    expect(node.execute).toHaveBeenCalledTimes(1);
    expect(result.claims.needLlm).toBe(true);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('reports the skip reason and returns the state unchanged', async () => {
    const node = new FlagNode();
    const onSkip = jest.fn();
    const input = state();
    input.message.sourceIsOfficial = true;

    const result = await runNode(node, input, onSkip);

    expect(node.shouldRun(input)).toBe(false);
    expect(node.execute).not.toHaveBeenCalled();
    expect(result).toBe(input);
    expect(result.claims.needLlm).toBe(false);
    expect(onSkip).toHaveBeenCalledWith('official source');
  });

  it('reports a generic reason for a node without skipReason', async () => {
    const execute = jest.fn();
    const node: PipelineNode = {
      name: 'bare',
      shouldRun: () => false,
      execute,
    };
    const onSkip = jest.fn();

    await runNode(node, state(), onSkip);

    expect(execute).not.toHaveBeenCalled();
    expect(onSkip).toHaveBeenCalledWith(UNSPECIFIED_SKIP_REASON);
  });
});

describe('PipelineNodeBase', () => {
  it('runs when the node declares no skip reason', () => {
    const node = new PlainNode();

    expect(node.skipReason(state())).toBeNull();
    expect(node.shouldRun(state())).toBe(true);
  });
});
