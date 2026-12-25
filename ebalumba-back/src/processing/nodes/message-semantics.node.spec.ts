import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { Source } from '../../source/entities/source.entity';
import { ProcessingState } from '../state/processing-state';
import { MessageSemanticsNode } from './message-semantics.node';

describe('MessageSemanticsNode', () => {
  it('always runs and leaves plain text as its own semantic text', async () => {
    const node = new MessageSemanticsNode();
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Hail near Riverton',
      rawPayload: null,
    } as unknown as RawMessage);
    state.normalization.text = 'hail near riverton';
    state.message.source = { externalId: 'northfield-watch' } as Source;

    expect(node.shouldRun(state)).toBe(true);
    await node.execute(state);

    expect(state.normalization.semanticText).toBe('hail near riverton');
    expect(state.normalization.symbolMentions).toEqual([]);
    expect(state.normalization.sourceEmojiTokens).toEqual([]);
  });
});
