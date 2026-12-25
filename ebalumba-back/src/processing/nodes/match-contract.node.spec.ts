import { SourceType } from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { Source } from '../../source/entities/source.entity';
import type { MessageStructureMatchingService } from '../contracts/message-structure-matching.service';
import { ProcessingState } from '../state/processing-state';
import { MatchContractNode } from './match-contract.node';

const WIRE_SOURCE = {
  id: 'source-wire',
  externalId: 'arcadia-emergency-wire',
  type: SourceType.HTTP_API,
  isOfficial: true,
} as Source;

function wireState(): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-1',
    text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
    sourceId: WIRE_SOURCE.id,
  } as RawMessage);
  state.message.source = WIRE_SOURCE;
  return state;
}

describe('MatchContractNode', () => {
  it('always runs and matches against the message source', async () => {
    const match = jest.fn(async (state: ProcessingState) => {
      state.contract.matched = true;
    });
    const node = new MatchContractNode({
      match,
    } as unknown as MessageStructureMatchingService);
    const state = wireState();

    expect(node.shouldRun(state)).toBe(true);
    await node.execute(state);

    expect(match).toHaveBeenCalledWith(state, WIRE_SOURCE);
    expect(state.contract.matched).toBe(true);
  });

  it('passes a null source for an unknown source', async () => {
    const match = jest.fn(async () => undefined);
    const node = new MatchContractNode({
      match,
    } as unknown as MessageStructureMatchingService);
    const state = wireState();
    state.message.source = null;

    await node.execute(state);

    expect(match).toHaveBeenCalledWith(state, null);
  });
});
