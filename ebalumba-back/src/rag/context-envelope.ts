import { isRecord } from './snapshot-record';

export interface ContextReplySegment {
  depth: number;
  text: string;
}

export interface ContextSegment {
  label: string;
  text: string;
}

export interface CanonicalContextEnvelope {
  representation: string;
  segments: ContextSegment[];
  current: string;
  replies: ContextReplySegment[];
}

/**
 * Canonical embedding input. Field order is fixed, replies are ordered by
 * strictly increasing depth, and message text is escaped by JSON.stringify.
 * Invalid depths throw before a representation is returned.
 */
export function contextEnvelope(input: {
  current: string;
  replies?: readonly ContextReplySegment[];
}): CanonicalContextEnvelope {
  const source = input.replies ?? [];
  for (const reply of source) {
    assertPositiveReplyDepth(reply.depth);
  }
  const replies = [...source].sort((left, right) => left.depth - right.depth);
  assertStrictlyIncreasingDepths(replies);
  const segments: ContextSegment[] = [
    { label: 'CURRENT', text: input.current },
    ...replies.map((item) => ({
      label: `REPLY_${item.depth}`,
      text: item.text,
    })),
  ];
  const representation = JSON.stringify({
    current: input.current,
    replies: replies.map((item) => ({ depth: item.depth, text: item.text })),
  });
  return {
    representation,
    segments,
    current: input.current,
    replies,
  };
}

export function sourceEmojiSignatureFromSegments(
  segments: readonly ContextSegment[],
): string {
  return segments
    .map((segment) => signatureSegment(segment.label, segment.text))
    .join('\n');
}

export function sourceEmojiTokensFromSegments(
  segments: readonly ContextSegment[],
): string[] {
  return segments.flatMap((segment) => emojiTokensIn(segment.text));
}

/**
 * Accepts only the canonical JSON envelope. Reply order and key order must
 * already match contextEnvelope(); this does not repair a plain-text string.
 */
export function parseCanonicalContextEnvelope(
  representation: string,
): CanonicalContextEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(representation);
  } catch {
    throw new Error(
      'contextRepresentation is not a canonical context envelope',
    );
  }
  if (!isRecord(parsed) || !exactKeys(parsed, ['current', 'replies'])) {
    throw new Error(
      'contextRepresentation is not a canonical context envelope',
    );
  }
  if (typeof parsed.current !== 'string' || !Array.isArray(parsed.replies)) {
    throw new Error(
      'contextRepresentation is not a canonical context envelope',
    );
  }
  const replies: ContextReplySegment[] = [];
  for (const item of parsed.replies) {
    if (!isRecord(item) || !exactKeys(item, ['depth', 'text'])) {
      throw new Error(
        'contextRepresentation is not a canonical context envelope',
      );
    }
    const depth = item.depth;
    const text = item.text;
    if (typeof depth !== 'number') {
      throw new Error(
        'contextRepresentation is not a canonical context envelope',
      );
    }
    assertPositiveReplyDepth(depth);
    if (typeof text !== 'string') {
      throw new Error(
        'contextRepresentation is not a canonical context envelope',
      );
    }
    replies.push({ depth, text });
  }
  assertStrictlyIncreasingDepths(replies);
  const envelope = contextEnvelope({ current: parsed.current, replies });
  if (envelope.representation !== representation) {
    throw new Error(
      'contextRepresentation is not a canonical context envelope',
    );
  }
  return envelope;
}

function assertPositiveReplyDepth(depth: number): void {
  if (!Number.isSafeInteger(depth) || depth < 1) {
    throw new Error(
      'contextRepresentation reply depth must be a positive safe integer',
    );
  }
}

function assertStrictlyIncreasingDepths(
  replies: readonly ContextReplySegment[],
): void {
  for (let index = 1; index < replies.length; index += 1) {
    const previous = replies[index - 1];
    const current = replies[index];
    if (!previous || !current || current.depth <= previous.depth) {
      throw new Error(
        'contextRepresentation reply depths must be strictly increasing',
      );
    }
  }
}

function signatureSegment(label: string, text: string): string {
  const tokens = emojiTokensIn(text);
  return tokens.length > 0 ? `${label}|${tokens.join('|')}` : label;
}

function emojiTokensIn(text: string): string[] {
  return text.match(/\[SRC_EMOJI_[0-9a-f]{64}\]/g) ?? [];
}

function exactKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(record);
  return (
    actual.length === keys.length &&
    keys.every((key, index) => actual[index] === key)
  );
}
