import {
  contextEnvelope,
  parseCanonicalContextEnvelope,
} from './context-envelope';

describe('canonical context envelope reply depths', () => {
  it('rejects duplicate depth [1, 1]', () => {
    expect(() =>
      contextEnvelope({
        current: 'child',
        replies: [
          { depth: 1, text: 'first' },
          { depth: 1, text: 'second' },
        ],
      }),
    ).toThrow(/strictly increasing/);
    expect(() =>
      parseCanonicalContextEnvelope(
        JSON.stringify({
          current: 'child',
          replies: [
            { depth: 1, text: 'first' },
            { depth: 1, text: 'second' },
          ],
        }),
      ),
    ).toThrow(/strictly increasing/);
  });

  it('sorts unordered [2, 1] into canonical [1, 2]', () => {
    const envelope = contextEnvelope({
      current: 'child',
      replies: [
        { depth: 2, text: 'later' },
        { depth: 1, text: 'earlier' },
      ],
    });
    expect(envelope.replies.map((reply) => reply.depth)).toEqual([1, 2]);
    expect(JSON.parse(envelope.representation)).toEqual({
      current: 'child',
      replies: [
        { depth: 1, text: 'earlier' },
        { depth: 2, text: 'later' },
      ],
    });
    expect(
      parseCanonicalContextEnvelope(envelope.representation).replies.map(
        (reply) => reply.depth,
      ),
    ).toEqual([1, 2]);
  });

  it('rejects a manually written unordered JSON envelope', () => {
    const unordered = JSON.stringify({
      current: 'child',
      replies: [
        { depth: 2, text: 'later' },
        { depth: 1, text: 'earlier' },
      ],
    });
    expect(() => parseCanonicalContextEnvelope(unordered)).toThrow(
      /strictly increasing/,
    );
  });

  it('allows gaps such as [1, 3]', () => {
    const envelope = contextEnvelope({
      current: 'child',
      replies: [
        { depth: 3, text: 'far' },
        { depth: 1, text: 'near' },
      ],
    });
    expect(envelope.replies.map((reply) => reply.depth)).toEqual([1, 3]);
    expect(
      parseCanonicalContextEnvelope(envelope.representation).replies.map(
        (reply) => reply.depth,
      ),
    ).toEqual([1, 3]);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects reply depth %s', (depth) => {
    expect(() =>
      contextEnvelope({
        current: 'child',
        replies: [{ depth, text: 'x' }],
      }),
    ).toThrow(/positive safe integer/);
    if (Number.isNaN(depth)) {
      return;
    }
    expect(() =>
      parseCanonicalContextEnvelope(
        JSON.stringify({
          current: 'child',
          replies: [{ depth, text: 'x' }],
        }),
      ),
    ).toThrow(/positive safe integer/);
  });
});
