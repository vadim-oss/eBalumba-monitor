import {
  normalizeTelegramChannelExternalId,
  toTelegramCursor,
  toTelegramDeletedMessage,
  toTelegramIncomingMessage,
  integerObjectText,
} from './telegram-message.mapper';
import { TelegramSource } from './telegram.types';

const TELEGRAM_LINK = 'https://t.me';

const source: TelegramSource = {
  id: 'source-1',
  name: 'Trusted Channel',
  externalId: '@trusted_channel',
  lastExternalMessageId: null,
};

describe('telegram message mapper', () => {
  it('maps a Telegram channel message to RawIncomingMessage', () => {
    const message = toTelegramIncomingMessage(source, {
      id: 123,
      message: ' storm cell heading toward Port Aldin ',
      date: 1_700_000_000,
      editDate: '2026-09-06T12:00:00.000Z',
      peerId: { toString: () => '-100123' },
      senderId: 42,
      className: 'Message',
    });

    expect(message).toMatchObject({
      sourceId: 'source-1',
      externalMessageId: '123',
      text: 'storm cell heading toward Port Aldin',
      deleted: false,
      replyToExternalMessageId: null,
      publishedAt: new Date('2023-11-14T22:13:20.000Z'),
      editedAt: new Date('2026-09-06T12:00:00.000Z'),
      rawPayload: {
        id: '123',
        sourceExternalId: '@trusted_channel',
        peerId: '-100123',
        telegramChannelId: null,
        senderId: 42,
        className: 'Message',
        replyTo: null,
      },
    });
  });

  it('extracts replyToMsgId from the Telegram reply header', () => {
    const mapped = toTelegramIncomingMessage(source, {
      id: 124,
      message: 'Changed course toward Bayside',
      date: 1_700_000_000,
      replyTo: {
        replyToMsgId: 123,
        replyToTopId: 120,
        replyToPeerId: { toString: () => '-100123' },
        quoteText: 'Storm cell toward Port Aldin',
        replyMedia: { className: 'MessageMediaPhoto' },
      },
    });

    expect(mapped?.replyToExternalMessageId).toBe('123');
    expect(mapped?.rawPayload).toEqual({
      id: '124',
      sourceExternalId: '@trusted_channel',
      peerId: null,
      telegramChannelId: null,
      senderId: null,
      className: null,
      replyTo: {
        messageId: '123',
        topMessageId: '120',
        peerId: '-100123',
        quoteText: 'Storm cell toward Port Aldin',
      },
    });
  });

  it('uses the Teleproto replyToMsgId getter when the header is missing fields', () => {
    const mapped = toTelegramIncomingMessage(source, {
      id: 125,
      message: 'confirmed',
      date: 1_700_000_000,
      replyToMsgId: 123n,
    });
    expect(mapped?.replyToExternalMessageId).toBe('123');
    expect(
      (mapped?.rawPayload as { replyTo: { messageId: string } }).replyTo
        .messageId,
    ).toBe('123');
  });

  it('does not treat a mention-only message as a reply', () => {
    const mapped = toTelegramIncomingMessage(source, {
      id: 126,
      message: '@trusted_channel storm cell toward Port Aldin',
      date: 1_700_000_000,
      entities: [{ className: 'MessageEntityMention' }],
    } as never);
    expect(mapped?.replyToExternalMessageId).toBeNull();
    expect((mapped?.rawPayload as { replyTo: unknown }).replyTo).toBeNull();
  });

  it('skips empty service/media-only messages', () => {
    expect(
      toTelegramIncomingMessage(source, {
        id: 124,
        message: '   ',
        date: new Date(),
      }),
    ).toBeNull();
  });

  it('maps an edit that removes all text as a deletion', () => {
    const mapped = toTelegramIncomingMessage(source, {
      id: 125,
      message: '  ',
      date: 1_700_000_000,
      editDate: 1_700_000_600,
    });

    expect(mapped).toMatchObject({
      externalMessageId: '125',
      text: '',
      deleted: true,
      rawPayload: {
        id: '125',
        sourceExternalId: '@trusted_channel',
        deleted: true,
      },
    });
  });

  it('maps a deleted message id without requiring text', () => {
    const mapped = toTelegramDeletedMessage(source, '99');
    expect(mapped.sourceId).toBe('source-1');
    expect(mapped.externalMessageId).toBe('99');
    expect(mapped.text).toBe('');
    expect(mapped.deleted).toBe(true);
    expect(mapped.publishedAt).toBeInstanceOf(Date);
    expect(mapped.rawPayload).toEqual({
      id: '99',
      sourceExternalId: '@trusted_channel',
      deleted: true,
    });
  });

  it('normalizes numeric cursors and rejects invalid cursor values', () => {
    expect(toTelegramCursor('42')).toBe(42);
    expect(toTelegramCursor('message-42')).toBeNull();
    expect(toTelegramCursor(null)).toBeNull();
  });

  it('normalizes Telegram link source external ids', () => {
    expect(
      normalizeTelegramChannelExternalId(`${TELEGRAM_LINK}/trusted/`),
    ).toBe('trusted');
    expect(normalizeTelegramChannelExternalId('@trusted')).toBe('trusted');
    expect(normalizeTelegramChannelExternalId('ArcadiaWire')).toBe(
      'arcadiawire',
    );
    expect(normalizeTelegramChannelExternalId('@ArcadiaWire')).toBe(
      'arcadiawire',
    );
    expect(
      normalizeTelegramChannelExternalId(`${TELEGRAM_LINK}/arcadiawire/`),
    ).toBe('arcadiawire');
  });
});

describe('integerObjectText', () => {
  it('reads integer objects and rejects plain objects and non-integers', () => {
    expect(integerObjectText({ toString: () => '-100123' })).toBe('-100123');
    expect(integerObjectText({ value: 1 })).toBeNull();
    expect(integerObjectText({ toString: () => 'channel' })).toBeNull();
    expect(integerObjectText(null)).toBeNull();
    expect(integerObjectText('42')).toBeNull();
  });
});
