import {
  MessageClass,
  MessageDecision,
  RagQualityStatus,
} from '../common/enums';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  applySourceEmojiScope,
  emojiScopeMatches,
  RUNTIME_EMOJI_SCOPE_MODE,
  SOURCE_EMOJI_NAMESPACE_UNAVAILABLE,
  SOURCE_EMOJI_SCOPE_MISMATCH,
} from './source-emoji-scope';
import { sourceEmojiToken } from '../processing/semantic/source-emoji';
import { resolveSourceNamespace } from '../processing/semantic/source-namespace';

function namespaceFor(channelIdentity: string): string {
  const namespace = resolveSourceNamespace({ channelIdentity });
  if (namespace === null) {
    throw new Error(`No source namespace for channel ${channelIdentity}`);
  }
  return namespace;
}

function hit(
  namespace: string,
  signature: string,
  decision = MessageDecision.ACTIONABLE,
): VerifiedExperienceHit {
  return {
    experienceId: `${namespace}-${signature}`,
    score: 0.99,
    claimSkeleton: [],
    locationPlaceholders: {},
    resolvedClaims: [],
    processingPath: 'LOCAL_RAG',
    messageDecision: decision,
    messageClass:
      decision === MessageDecision.NON_ACTIONABLE
        ? MessageClass.WEATHER
        : MessageClass.THREAT,
    provenance: {
      messageUnderstandingRunId: 'run',
      rawMessageId: 'raw',
      sourceId: namespace,
      qualityStatus: RagQualityStatus.VERIFIED,
      sourceNamespace: namespace,
      sourceEmojiSignature: signature,
    },
  };
}

describe('source emoji confidence gate', () => {
  const channelA = namespaceFor('101');
  const channelB = namespaceFor('202');
  const waveA = sourceEmojiToken(channelA, '🌊');
  const waveB = sourceEmojiToken(channelB, '🌊');
  const signatureA = `CURRENT|${waveA}`;
  const signatureB = `CURRENT|${waveB}`;

  it('does not let "storm cell toward Port Aldin 🌊" from channel B use a channel A neighbor', () => {
    const scoped = applySourceEmojiScope({
      hits: [hit(channelA, signatureA)],
      sourceNamespace: channelB,
      sourceEmojiSignature: signatureB,
      emojiPresent: true,
    });
    expect(scoped.hits).toEqual([]);
    expect(scoped.reasons).toEqual([SOURCE_EMOJI_SCOPE_MISMATCH]);
  });

  it('keeps a same-channel neighbor only when the embedded signature matches', () => {
    const neighbor = hit(channelA, signatureA, MessageDecision.NON_ACTIONABLE);
    const parentScoped = hit(channelA, `CURRENT\nREPLY_1|${waveA}`);
    const scoped = applySourceEmojiScope({
      hits: [neighbor, parentScoped, hit(channelB, signatureB)],
      sourceNamespace: channelA,
      sourceEmojiSignature: signatureA,
      emojiPresent: true,
    });
    expect(scoped.reasons).toEqual([]);
    expect(scoped.hits).toEqual([neighbor]);
  });

  it('keeps the cross-source corpus when the embedded context has no emoji', () => {
    const neighbor = hit(channelA, 'CURRENT');
    const scoped = applySourceEmojiScope({
      hits: [neighbor],
      sourceNamespace: channelB,
      sourceEmojiSignature: 'CURRENT',
      emojiPresent: false,
    });
    expect(scoped.hits).toEqual([neighbor]);
    expect(scoped.reasons).toEqual([]);
  });

  it('rejects emoji without a channel namespace', () => {
    const scoped = applySourceEmojiScope({
      hits: [hit(channelA, signatureA)],
      sourceNamespace: null,
      sourceEmojiSignature: '',
      emojiPresent: true,
    });
    expect(scoped.hits).toEqual([]);
    expect(scoped.reasons).toEqual([SOURCE_EMOJI_NAMESPACE_UNAVAILABLE]);
  });
});

describe('emojiScopeMatches (what-if modes)', () => {
  const query = {
    sourceNamespace: 'tg:channel:1',
    sourceEmojiSignature: 'A|B|A',
    sourceEmojiTokens: ['A', 'B', 'A'],
  };
  const candidate = (
    namespace: string,
    signature: string,
    tokens: string[],
  ) => ({
    sourceNamespace: namespace,
    sourceEmojiSignature: signature,
    sourceEmojiTokens: tokens,
  });

  it.each([
    [
      'EXACT_SIGNATURE',
      candidate('tg:channel:1', 'A|B|A', ['A', 'B', 'A']),
      true,
    ],
    ['EXACT_SIGNATURE', candidate('tg:channel:1', 'B|A', ['B', 'A']), false],
    ['NAMESPACE_ONLY', candidate('tg:channel:1', 'C', ['C']), true],
    [
      'NAMESPACE_ONLY',
      candidate('tg:channel:2', 'A|B|A', ['A', 'B', 'A']),
      false,
    ],
    [
      'NAMESPACE_TOKEN_OVERLAP',
      candidate('tg:channel:1', 'B|C', ['B', 'C']),
      true,
    ],
    ['NAMESPACE_TOKEN_OVERLAP', candidate('tg:channel:1', 'C', ['C']), false],
    [
      'NAMESPACE_TOKEN_SET_EQUAL',
      candidate('tg:channel:1', 'B|A', ['B', 'A']),
      true,
    ],
    ['NAMESPACE_TOKEN_SET_EQUAL', candidate('tg:channel:1', 'A', ['A']), false],
    ['NONE', candidate('tg:channel:2', 'Z', ['Z']), true],
  ] as const)('%s → %s', (mode, hit, expected) => {
    expect(emojiScopeMatches(mode, query, hit)).toBe(expected);
  });

  it('keeps the runtime default at the exact signature', () => {
    expect(RUNTIME_EMOJI_SCOPE_MODE).toBe('EXACT_SIGNATURE');
  });
});
