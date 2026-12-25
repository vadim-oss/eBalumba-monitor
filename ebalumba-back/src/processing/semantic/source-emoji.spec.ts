import { inStateGeo } from '../../rag/dataset/fixtures/placeholder-geo';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import { assignMessageSemantics } from './assign-message-semantics';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import {
  extractSymbolMentions,
  isEmojiGrapheme,
  sourceEmojiToken,
} from './source-emoji';
import { graphemeSpans } from './grapheme';
import { Api } from 'teleproto';
import bigInt from 'big-integer';
import { toTelegramIncomingMessage } from '../../source/adapters/telegram-message.mapper';
import {
  resolveSourceNamespace,
  telegramChannelIdentityFromPayload,
} from './source-namespace';
import { RagTextCanonicalizer } from '../../rag/rag-text-canonicalizer';
import { buildClaimLinkingInput } from '../../ai/agents/claim-linking.input';
import {
  ClaimLocationSource,
  MessageClass,
  MessageDecision,
  RagQualityStatus,
  SourceType,
} from '../../common/enums';
import { resolveNonActionableFromVerifiedNeighbors } from '../../rag/local-non-actionable-resolver';
import {
  applySourceEmojiScope,
  SOURCE_EMOJI_SCOPE_MISMATCH,
} from '../../rag/source-emoji-scope';
import type { VerifiedExperienceHit } from '../../rag/verified-experience-hit';

const TELEGRAM_LINK = 'https://t.me';

const WAVE = '🌊';
const STORM_CLOUD = '🌩️';
const ZWJ = '👨‍👩‍👧‍👦';
const FLAG = '🇦🇶';

function tokenFor(namespace: string | null, emoji: string): string {
  if (namespace === null) {
    throw new Error('expected a resolved source namespace');
  }
  return sourceEmojiToken(namespace, emoji);
}

describe('source-scoped emoji normalization', () => {
  it('uses Api.PeerChannel.channelId and the archive channel id as one namespace', () => {
    const peer = new Api.PeerChannel({
      channelId: bigInt('1000000001'),
    });
    const mapped = toTelegramIncomingMessage(
      {
        id: 'source-1',
        name: 'Archive',
        externalId: 'northfield-watch',
        lastExternalMessageId: null,
      },
      {
        id: 10,
        message: '🌊 toward riverton',
        date: 1_700_000_000,
        peerId: peer,
      },
    );
    const liveNamespace = resolveSourceNamespace({
      channelIdentity: telegramChannelIdentityFromPayload(mapped?.rawPayload),
    });
    const archiveNamespace = resolveSourceNamespace({
      channelIdentity: '1000000001',
    });
    expect(mapped?.rawPayload).toMatchObject({
      telegramChannelId: '1000000001',
    });
    expect(liveNamespace).toBe('tg:channel:1000000001');
    expect(archiveNamespace).toBe(liveNamespace);
    const token = tokenFor(liveNamespace, WAVE);
    expect(tokenFor(archiveNamespace, WAVE)).toBe(token);
    const canonicalizer = new RagTextCanonicalizer();
    const text = '🌊 toward riverton';
    const live = canonicalizer.canonicalizeContext({
      currentText: text,
      currentMentions: [],
      sourceNamespace: liveNamespace,
    });
    const archive = canonicalizer.canonicalizeContext({
      currentText: text,
      currentMentions: [],
      sourceNamespace: archiveNamespace,
    });
    expect(live.contextRepresentation).toBe(archive.contextRepresentation);
    expect(live.contextRepresentation).toContain(token);
  });

  it('keeps emoji in normalizedText and records whole graphemes', () => {
    const raw = '🌧 Coldwater (Northfield state)';
    const normalized = normalizeMessageText(raw);
    expect(normalized.normalizedText).toContain('🌧');
    const state = new ProcessingState({
      id: 'raw-1',
      text: raw,
      rawPayload: { telegramChannelId: '100' },
    } as RawMessage);
    state.normalization.text = normalized.normalizedText;
    const before = state.normalization.text;
    assignMessageSemantics(state, {
      payload: { peerId: '-100100' },
      externalId: 'ArcadiaWire',
    });
    expect(state.normalization.text).toBe(before);
    expect(state.normalization.symbolMentions).toHaveLength(1);
    expect(
      state.normalization.symbolMentions[0]?.end -
        state.normalization.symbolMentions[0]?.start,
    ).toBeGreaterThan(1);
    expect(state.normalization.semanticText.startsWith('[SRC_EMOJI_')).toBe(
      true,
    );
    expect(state.normalization.semanticText).not.toContain('🌧');
    expect(state.normalization.semanticText).toContain('coldwater');
  });

  it('tokens are stable per source and emoji, and opaque', () => {
    const channelA = resolveSourceNamespace({ channelIdentity: '100' });
    const channelB = resolveSourceNamespace({ channelIdentity: '200' });
    const waveA = tokenFor(channelA, WAVE);
    expect(tokenFor(channelA, WAVE)).toBe(waveA);
    expect(tokenFor(channelB, WAVE)).not.toBe(waveA);
    expect(tokenFor(channelA, STORM_CLOUD)).not.toBe(waveA);
    expect(waveA).toMatch(/^\[SRC_EMOJI_[0-9a-f]{64}\]$/);
    expect(waveA).not.toMatch(/STORM_|WIND|🌊/);
  });

  it('uses the same namespace and token for live -100 peerId and archive channel id', () => {
    const live = resolveSourceNamespace({ channelIdentity: '-1001000000001' });
    const archive = resolveSourceNamespace({ channelIdentity: '1000000001' });
    const prefixed = resolveSourceNamespace({
      channelIdentity: 'telegram:channel:1000000001',
    });
    expect(live).toBe('tg:channel:1000000001');
    expect(archive).toBe(live);
    expect(prefixed).toBe(live);
    expect(tokenFor(live, WAVE)).toBe(tokenFor(archive, WAVE));
    expect(resolveSourceNamespace({ channelIdentity: 123 })).toBe(
      'tg:channel:123',
    );
    expect(resolveSourceNamespace({ channelIdentity: ' 123 ' })).toBe(
      'tg:channel:123',
    );
  });

  it('replays a missing peerId through Source.externalId and rejects a UUID', () => {
    const replay = resolveSourceNamespace({
      channelIdentity: null,
      externalId: 'ArcadiaWire',
    });
    expect(replay).toBe('tg:external:arcadiawire');
    expect(resolveSourceNamespace({ externalId: '@ArcadiaWire' })).toBe(replay);
    expect(
      resolveSourceNamespace({
        externalId: `${TELEGRAM_LINK}/arcadiawire/`,
      }),
    ).toBe(replay);
    expect(
      resolveSourceNamespace({
        channelIdentity: null,
        externalId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toBeNull();
  });

  it('does not split ZWJ sequences, flags, or variation selectors', () => {
    for (const grapheme of [
      ZWJ,
      FLAG,
      STORM_CLOUD,
      '🌧',
      '🌪',
      '🔥',
      '🌀',
      '⚠',
      '🗺',
      WAVE,
    ]) {
      const spans = graphemeSpans(grapheme);
      expect(spans).toHaveLength(1);
      expect(isEmojiGrapheme(spans[0].grapheme)).toBe(true);
      expect(extractSymbolMentions(`x ${grapheme} y`, 'tg:1')).toHaveLength(1);
    }
  });

  it('canonicalizes live and offline text with the same source namespace', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const namespace = resolveSourceNamespace({ channelIdentity: '100' });
    const text = '🌊 toward riverton';
    const live = canonicalizer.canonicalizeContext({
      currentText: text,
      currentMentions: [],
      sourceNamespace: namespace,
    });
    const offline = canonicalizer.canonicalizeContext({
      currentText: text,
      currentMentions: [],
      sourceNamespace: resolveSourceNamespace({ channelIdentity: '-100100' }),
    });
    expect(live.contextRepresentation).toBe(offline.contextRepresentation);
    expect(live.currentCanonicalText).toContain('[SRC_EMOJI_');
    expect(live.currentCanonicalText).not.toContain(WAVE);
  });

  it('does not send structureHints to the LLM', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: '🌊 toward riverton',
    } as RawMessage);
    state.message.sourceType = SourceType.TELEGRAM;
    state.contract.structureHints = {
      contractCode: 'WIRE_STATUS_V1',
      contractVersion: '2',
      configHash: 'abc',
      parserKey: 'compact_target',
      parserVersion: '1',
      matched: true,
      deterministicFinalizable: false,
      sections: [],
      threatMentions: [],
      locations: [],
      directions: [],
      unconsumedTextLength: 1,
      diagnostics: [],
    };
    const input = buildClaimLinkingInput(state, []);
    expect(input.trustedContext).not.toHaveProperty('structureHints');
    expect(input.currentMessage.text).toBe('🌊 toward riverton');
    expect(JSON.stringify(input)).not.toContain('STORM_WIND');
  });

  it('builds the child signature from the parent emoji that is embedded', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const namespace = resolveSourceNamespace({
      channelIdentity: '-1001000000001',
    });
    const parent = tokenFor(namespace, WAVE);
    const child = canonicalizer.canonicalizeContext({
      currentText: 'another one, same place',
      currentMentions: [],
      sourceNamespace: namespace,
      replies: [
        {
          text: '🌊 toward riverton',
          mentions: [],
          rawMessageId: 'parent',
          depth: 1,
        },
      ],
    });
    expect(child.sourceEmojiSignature).toBe(`CURRENT\nREPLY_1|${parent}`);
    expect(child.sourceEmojiTokens).toEqual([parent]);
    expect(child.contextRepresentation).toContain(parent);
  });

  it('keeps only emoji from the reply texts that were actually embedded', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const namespace = resolveSourceNamespace({ channelIdentity: '1000000001' });
    const wave = tokenFor(namespace, WAVE);
    const fire = tokenFor(namespace, '🔥');
    const truncated = canonicalizer.canonicalizeContext({
      currentText: 'another one, same place',
      currentMentions: [],
      sourceNamespace: namespace,
      replies: [
        {
          text: '🌊 toward riverton',
          mentions: [],
          rawMessageId: 'near',
          depth: 1,
        },
      ],
    });
    const full = canonicalizer.canonicalizeContext({
      currentText: 'another one, same place',
      currentMentions: [],
      sourceNamespace: namespace,
      replies: [
        {
          text: '🌊 toward riverton',
          mentions: [],
          rawMessageId: 'near',
          depth: 1,
        },
        {
          text: '🔥 further on',
          mentions: [],
          rawMessageId: 'far',
          depth: 2,
        },
      ],
    });
    expect(truncated.sourceEmojiSignature).toBe(`CURRENT\nREPLY_1|${wave}`);
    expect(truncated.sourceEmojiTokens).toEqual([wave]);
    expect(truncated.sourceEmojiSignature).not.toContain(fire);
    expect(full.sourceEmojiSignature).toBe(
      `CURRENT\nREPLY_1|${wave}\nREPLY_2|${fire}`,
    );
    expect(full.sourceEmojiTokens).toEqual([wave, fire]);
    expect(full.contextRepresentation).toContain(fire);
    expect(truncated.contextRepresentation).not.toContain(fire);
  });

  it('does not collapse the same emoji in the current message and its parent', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const namespace = resolveSourceNamespace({ channelIdentity: '1000000001' });
    const token = tokenFor(namespace, WAVE);
    const both = canonicalizer.canonicalizeContext({
      currentText: '🌊 here',
      currentMentions: [],
      sourceNamespace: namespace,
      replies: [
        {
          text: '🌊 there',
          mentions: [],
          rawMessageId: 'parent',
          depth: 1,
        },
      ],
    });
    const currentOnly = canonicalizer.canonicalizeContext({
      currentText: '🌊 here',
      currentMentions: [],
      sourceNamespace: namespace,
    });
    expect(both.sourceEmojiSignature).toBe(
      `CURRENT|${token}\nREPLY_1|${token}`,
    );
    expect(currentOnly.sourceEmojiSignature).toBe(`CURRENT|${token}`);
    expect(both.sourceEmojiTokens).toEqual([token, token]);
  });

  it('keeps emoji order inside one embedded segment', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const namespace = resolveSourceNamespace({ channelIdentity: '1000000001' });
    const wave = tokenFor(namespace, WAVE);
    const fire = tokenFor(namespace, '🔥');
    const context = canonicalizer.canonicalizeContext({
      currentText: '🌊 then 🔥',
      currentMentions: [],
      sourceNamespace: namespace,
    });
    expect(context.sourceEmojiSignature).toBe(`CURRENT|${wave}|${fire}`);
    expect(context.sourceEmojiTokens).toEqual([wave, fire]);
  });

  it('does not treat a literal REPLY line in the current message as a reply chain', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const namespace = resolveSourceNamespace({ channelIdentity: '1000000001' });
    expect(namespace).toBe('tg:channel:1000000001');
    const wave = sourceEmojiToken(namespace ?? '', WAVE);
    const fire = sourceEmojiToken(namespace ?? '', '🔥');
    const literal = '🌊 toward Riverton\nREPLY_1: 🔥 toward Coldwater';
    const mentionStart = literal.indexOf('Riverton');
    const embedded = canonicalizer.canonicalizeContext({
      currentText: literal,
      currentMentions: [
        {
          start: mentionStart,
          end: mentionStart + 'Riverton'.length,
          text: 'Riverton',
          regionId: 'community-riverton',
          geo: inStateGeo('state-northfield'),
        },
      ],
      sourceNamespace: namespace,
    });
    const replied = canonicalizer.canonicalizeContext({
      currentText: '🌊 toward Riverton',
      currentMentions: [],
      sourceNamespace: namespace,
      replies: [
        {
          text: '🔥 toward Coldwater',
          mentions: [],
          rawMessageId: 'parent',
          depth: 1,
        },
      ],
    });
    expect(embedded.contextRepresentation).not.toBe(
      replied.contextRepresentation,
    );
    expect(embedded.sourceEmojiSignature).toBe(`CURRENT|${wave}|${fire}`);
    expect(embedded.sourceEmojiTokens).toEqual([wave, fire]);
    expect(replied.sourceEmojiSignature).toBe(
      `CURRENT|${wave}\nREPLY_1|${fire}`,
    );
    expect(replied.sourceEmojiTokens).toEqual([wave, fire]);
    expect(embedded.replyItems).toEqual([]);
    expect(JSON.parse(embedded.contextRepresentation)).toMatchObject({
      replies: [],
    });
    expect(embedded.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      provenance: ClaimLocationSource.CURRENT,
    });
    expect(
      Object.values(embedded.locationPlaceholders).some(
        (item) => item.provenance === ClaimLocationSource.REPLY,
      ),
    ).toBe(false);

    const neighbors = ['b1', 'b2', 'b3'].map((id) =>
      negativeNeighbor(id, namespace ?? '', replied.sourceEmojiSignature),
    );
    const scoped = applySourceEmojiScope({
      hits: neighbors,
      sourceNamespace: namespace,
      sourceEmojiSignature: embedded.sourceEmojiSignature,
      emojiPresent: true,
    });
    expect(scoped.hits).toEqual([]);
    expect(scoped.reasons).toEqual([SOURCE_EMOJI_SCOPE_MISMATCH]);
    expect(
      resolveNonActionableFromVerifiedNeighbors({
        hits: scoped.hits,
        ignoreSimilarityThreshold: 0.98,
        conflictSimilarityThreshold: 0.95,
        minVerifiedNeighbors: 3,
        minClassAgreement: 1,
      }).ok,
    ).toBe(false);
    const sameChain = applySourceEmojiScope({
      hits: neighbors,
      sourceNamespace: namespace,
      sourceEmojiSignature: replied.sourceEmojiSignature,
      emojiPresent: true,
    });
    expect(
      resolveNonActionableFromVerifiedNeighbors({
        hits: sameChain.hits,
        ignoreSimilarityThreshold: 0.98,
        conflictSimilarityThreshold: 0.95,
        minVerifiedNeighbors: 3,
        minClassAgreement: 1,
      }).ok,
    ).toBe(true);
  });

  it('escapes quotes, backslash, CRLF and literal JSON inside the envelope', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const tricky =
      'say "hi" \\ path\r\n{"current":"x","replies":[{"depth":1,"text":"y"}]}';
    const currentOnly = canonicalizer.canonicalizeContext({
      currentText: tricky,
      currentMentions: [],
      sourceNamespace: 'tg:channel:1000000001',
    });
    expect(currentOnly.contextRepresentation).toBe(
      JSON.stringify({ current: tricky, replies: [] }),
    );
    expect(JSON.parse(currentOnly.contextRepresentation)).toEqual({
      current: tricky,
      replies: [],
    });
    expect(currentOnly.sourceEmojiSignature).toBe('CURRENT');
    const asReply = canonicalizer.canonicalizeContext({
      currentText: 'plain',
      currentMentions: [],
      sourceNamespace: 'tg:channel:1000000001',
      replies: [
        {
          text: tricky,
          mentions: [],
          rawMessageId: 'parent',
          depth: 1,
        },
      ],
    });
    expect(asReply.contextRepresentation).not.toBe(
      currentOnly.contextRepresentation,
    );
    expect(JSON.parse(asReply.contextRepresentation)).toEqual({
      current: 'plain',
      replies: [{ depth: 1, text: tricky }],
    });
    expect(asReply.sourceEmojiSignature).toBe('CURRENT\nREPLY_1');
  });
});

function negativeNeighbor(
  id: string,
  namespace: string,
  signature: string,
): VerifiedExperienceHit {
  return {
    experienceId: id,
    score: 0.99,
    claimSkeleton: [],
    locationPlaceholders: {},
    resolvedClaims: [],
    processingPath: 'LOCAL_RAG',
    messageDecision: MessageDecision.NON_ACTIONABLE,
    messageClass: MessageClass.WEATHER,
    provenance: {
      messageUnderstandingRunId: id,
      rawMessageId: id,
      sourceId: `source-${id}`,
      qualityStatus: RagQualityStatus.VERIFIED,
      sourceNamespace: namespace,
      sourceEmojiSignature: signature,
    },
  };
}
