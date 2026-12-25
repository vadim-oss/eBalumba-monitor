import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { RawMessageContextService } from '../raw-message-context.service';
import { ProcessingState } from '../state/processing-state';
import { LoadReplyContextNode } from './load-reply-context.node';
import type { LookupAliasesNode } from './lookup-aliases.node';

function lookupResult(status: 'resolved' | 'missing') {
  const resolved = status === 'resolved';
  return {
    status,
    chain: resolved
      ? [
          {
            rawMessageId: 'parent',
            externalMessageId: 'ctx-001',
            text: 'Hail near Riverton',
            publishedAt: new Date('2026-09-15T10:00:00.000Z'),
            depth: 1,
            relation: 'REPLY',
          },
        ]
      : [],
    loadedDepth: resolved ? 1 : 0,
    loadedMessages: resolved ? 1 : 0,
    totalChars: resolved ? 18 : 0,
    stopReason: resolved ? 'ROOT' : 'MISSING_PARENT',
    truncated: false,
    missingAncestor: !resolved,
  };
}

function harness(status: 'resolved' | 'missing') {
  const loadReplyContextChain = jest.fn(async () => lookupResult(status));
  const lookupMentions = jest.fn(async () => []);
  const node = new LoadReplyContextNode(
    { loadReplyContextChain } as unknown as RawMessageContextService,
    { lookupMentions } as unknown as LookupAliasesNode,
  );
  return { node, loadReplyContextChain, lookupMentions };
}

function reply(): ProcessingState {
  const state = new ProcessingState({
    id: 'child',
    text: 'Now hail there too',
    sourceId: 'source-1',
    replyToExternalMessageId: 'ctx-001',
  } as RawMessage);
  state.message.defaultRegionId = 'NORTHFIELD';
  return state;
}

describe('LoadReplyContextNode', () => {
  it('runs only for a reply', () => {
    const { node } = harness('resolved');
    const plain = new ProcessingState({ id: 'raw-1', text: 'x' } as RawMessage);

    expect(node.shouldRun(reply())).toBe(true);
    expect(node.shouldRun(plain)).toBe(false);
    expect(node.skipReason(plain)).toBe('not a reply');
  });

  it('attaches the chain and looks up the place names in it', async () => {
    const { node, lookupMentions } = harness('resolved');

    const state = await node.execute(reply());

    expect(state.reply.parentStatus).toBe('resolved');
    expect(state.reply.chain).toHaveLength(1);
    expect(state.reply.totalChars).toBe(18);
    expect(lookupMentions).toHaveBeenCalledWith({
      text: 'Hail near Riverton',
      sourceId: 'source-1',
      defaultRegionId: 'NORTHFIELD',
    });
  });

  it('records a missing parent without looking anything up', async () => {
    const { node, lookupMentions } = harness('missing');

    const state = await node.execute(reply());

    expect(state.reply.parentStatus).toBe('missing');
    expect(state.reply.missingAncestor).toBe(true);
    expect(lookupMentions).not.toHaveBeenCalled();
  });
});
