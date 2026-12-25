import {
  assembleReplyChain,
  hashReplyContextText,
  replyContextChainSnapshot,
  toLlmReplyContextChain,
  type ReplyChainSqlRow,
} from './reply-context-chain';
import type { RawMessageReplyContext } from './state/processing-state';

function row(overrides: Partial<ReplyChainSqlRow>): ReplyChainSqlRow {
  return {
    id: 'parent-1',
    externalMessageId: 'ctx-001',
    replyToExternalMessageId: null,
    text: 'Tornado heading to Port Aldin',
    publishedAt: new Date('2026-09-15T10:00:00.000Z'),
    processingStatus: 'PROCESSED',
    textHash: null,
    depth: 1,
    seedStop: null,
    nextStop: 'ROOT',
    visited: ['parent-1'],
    ...overrides,
  };
}

describe('assembleReplyChain', () => {
  it('keeps seven ancestors under default limits', () => {
    const rows = Array.from({ length: 7 }, (_, index) =>
      row({
        id: `p${index + 1}`,
        externalMessageId: `ctx-${index + 1}`,
        depth: index + 1,
        text: `msg-${index + 1}`,
        replyToExternalMessageId: index === 6 ? null : `ctx-${index + 2}`,
        nextStop: index === 6 ? 'ROOT' : 'CONTINUE',
      }),
    );
    const lookup = assembleReplyChain(rows, { maxDepth: 12, maxChars: 12_000 });
    expect(lookup.chain).toHaveLength(7);
    expect(lookup.loadedDepth).toBe(7);
    expect(lookup.stopReason).toBe('ROOT');
    expect(lookup.status).toBe('resolved');
  });

  it('stops at MAX_DEPTH 12', () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
      row({
        id: `p${index + 1}`,
        depth: index + 1,
        text: 'x',
        replyToExternalMessageId: 'next',
        nextStop: index === 11 ? 'MAX_DEPTH' : 'CONTINUE',
      }),
    );
    const lookup = assembleReplyChain(rows, { maxDepth: 12, maxChars: 12_000 });
    expect(lookup.chain).toHaveLength(12);
    expect(lookup.stopReason).toBe('MAX_DEPTH');
  });

  it('applies MAX_CHARS after the first parent', () => {
    const lookup = assembleReplyChain(
      [
        row({ id: 'p1', depth: 1, text: 'aa', nextStop: 'CONTINUE' }),
        row({
          id: 'p2',
          depth: 2,
          text: 'bbbbbbbbbb',
          nextStop: 'ROOT',
        }),
      ],
      { maxDepth: 12, maxChars: 5 },
    );
    expect(lookup.chain.map((item) => item.rawMessageId)).toEqual(['p1']);
    expect(lookup.stopReason).toBe('MAX_CHARS');
    expect(lookup.truncated).toBe(true);
    expect(lookup.missingAncestor).toBe(false);
  });

  it('records CYCLE from the last included hop', () => {
    const lookup = assembleReplyChain(
      [row({ nextStop: 'CYCLE', replyToExternalMessageId: 'ctx-001' })],
      { maxDepth: 12, maxChars: 12_000 },
    );
    expect(lookup.chain).toHaveLength(1);
    expect(lookup.stopReason).toBe('CYCLE');
  });

  it('returns MISSING when the seed parent is absent', () => {
    const lookup = assembleReplyChain(
      [
        row({
          id: null,
          seedStop: 'MISSING',
          nextStop: 'MISSING',
          text: null,
        }),
      ],
      { maxDepth: 12, maxChars: 12_000 },
    );
    expect(lookup.status).toBe('missing');
    expect(lookup.stopReason).toBe('MISSING');
    expect(lookup.missingAncestor).toBe(true);
  });

  it('returns SKIPPED when the seed parent is skipped', () => {
    const lookup = assembleReplyChain(
      [
        row({
          seedStop: 'SKIPPED',
          processingStatus: 'SKIPPED',
          nextStop: 'SKIPPED',
        }),
      ],
      { maxDepth: 12, maxChars: 12_000 },
    );
    expect(lookup.status).toBe('skipped');
    expect(lookup.chain).toEqual([]);
  });

  it('keeps a partial chain when a later ancestor is missing', () => {
    const lookup = assembleReplyChain(
      [
        row({
          id: 'b',
          externalMessageId: 'ctx-b',
          replyToExternalMessageId: 'ctx-a',
          text: 'Changed course to Bayside',
          depth: 1,
          nextStop: 'MISSING',
        }),
      ],
      { maxDepth: 12, maxChars: 12_000 },
    );
    expect(lookup.status).toBe('resolved');
    expect(lookup.missingAncestor).toBe(true);
    expect(lookup.stopReason).toBe('MISSING');
    expect(lookup.chain.map((item) => item.rawMessageId)).toEqual(['b']);
  });

  it('clips an oversized direct parent so LLM text stays within MAX_CHARS', () => {
    const lookup = assembleReplyChain(
      [
        row({
          id: 'p1',
          depth: 1,
          text: 'abcdefghij',
          nextStop: 'ROOT',
        }),
      ],
      { maxDepth: 12, maxChars: 5 },
    );
    expect(lookup.chain).toHaveLength(1);
    expect(lookup.chain[0]?.text).toBe('abcde');
    expect(lookup.totalChars).toBe(5);
    expect(lookup.truncated).toBe(true);
    expect(lookup.stopReason).toBe('MAX_CHARS');
    const snapshot = replyContextChainSnapshot(lookup.chain, {
      truncated: lookup.truncated,
      stopReason: lookup.stopReason,
      missingAncestor: lookup.missingAncestor,
    });
    expect(snapshot.items[0]?.text).toBe('abcde');
    expect(snapshot.items[0]?.textHash).toBe(hashReplyContextText('abcde'));
    expect(snapshot.truncated).toBe(true);
    expect(
      toLlmReplyContextChain(lookup.chain).reduce(
        (sum, item) => sum + item.text.length,
        0,
      ),
    ).toBeLessThanOrEqual(5);
  });

  it('does not include ancestors deeper than 12', () => {
    const rows = Array.from({ length: 13 }, (_, index) =>
      row({
        id: `p${index + 1}`,
        depth: index + 1,
        text: 'x',
        replyToExternalMessageId: 'next',
        nextStop: index === 11 ? 'MAX_DEPTH' : 'CONTINUE',
      }),
    );
    const lookup = assembleReplyChain(rows, { maxDepth: 12, maxChars: 12_000 });
    expect(lookup.chain).toHaveLength(12);
    expect(lookup.loadedDepth).toBe(12);
    expect(lookup.stopReason).toBe('MAX_DEPTH');
  });
});

describe('toLlmReplyContextChain', () => {
  it('orders ancestors oldest-first while keeping depth', () => {
    const item = (depth: number, text: string): RawMessageReplyContext => ({
      rawMessageId: `raw-${depth}`,
      externalMessageId: `ctx-${depth}`,
      text,
      publishedAt: new Date('2026-09-15T10:00:00.000Z'),
      depth,
      relation: 'REPLY',
      locationMentions: [],
    });
    const chain = toLlmReplyContextChain([
      item(1, 'Changed course to Bayside'),
      item(2, 'Tornado heading to Port Aldin'),
    ]);
    expect(chain.map((entry) => entry.depth)).toEqual([2, 1]);
    expect(chain.map((entry) => entry.text)).toEqual([
      'Tornado heading to Port Aldin',
      'Changed course to Bayside',
    ]);
  });
});
