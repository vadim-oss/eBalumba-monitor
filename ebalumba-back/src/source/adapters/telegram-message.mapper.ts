import { SourceType } from '../../common/enums';
import { Source } from '../entities/source.entity';
import { RawIncomingMessage } from '../interfaces/raw-incoming-message.interface';
import { canonicalTelegramChannelId } from '../telegram-channel-id';
import { TelegramMessageLike, TelegramSource } from './telegram.types';

/** Numeric dates below this are Unix seconds (Telegram), above it milliseconds. */
const UNIX_SECONDS_UPPER_BOUND = 10_000_000_000;

/**
 * The message as ingestion takes it; null for a message without text
 * (service and media-only posts). An edit that leaves no text is mapped as a
 * deletion: the edited post carries no text, so whatever it said before is
 * retracted like a deleted post.
 */
export function toTelegramIncomingMessage(
  source: TelegramSource,
  message: TelegramMessageLike,
): RawIncomingMessage | null {
  const externalMessageId = toExternalMessageId(message.id);
  const text = toMessageText(message);
  if (externalMessageId && !text && telegramDate(message.editDate)) {
    return toTelegramDeletedMessage(source, externalMessageId);
  }
  if (!externalMessageId || !text) {
    return null;
  }

  const replyToExternalMessageId = toReplyToExternalMessageId(message);
  const replyTo = serializeTelegramReplyTo(message);

  return {
    sourceId: source.id,
    externalMessageId,
    publishedAt: telegramDate(message.date) ?? new Date(),
    editedAt: telegramDate(message.editDate) ?? undefined,
    text,
    deleted: false,
    replyToExternalMessageId,
    rawPayload: {
      id: externalMessageId,
      sourceExternalId: source.externalId,
      peerId: serializeTelegramValue(message.peerId),
      telegramChannelId: canonicalTelegramChannelId(message.peerId),
      senderId: serializeTelegramValue(message.senderId),
      className:
        typeof message.className === 'string' ? message.className : null,
      replyTo,
    },
  };
}

export function toTelegramDeletedMessage(
  source: TelegramSource,
  messageId: string,
): RawIncomingMessage {
  return {
    sourceId: source.id,
    externalMessageId: messageId,
    publishedAt: new Date(),
    text: '',
    deleted: true,
    replyToExternalMessageId: null,
    rawPayload: {
      id: messageId,
      sourceExternalId: source.externalId,
      deleted: true,
    },
  };
}

export function toTelegramCursor(
  value: string | null | undefined,
): number | null {
  if (!value) {
    return null;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function normalizeTelegramChannelExternalId(value: string): string {
  let text = value.trim();
  text = text.replace(/^https?:\/\/t\.me\//i, '');
  text = text.replace(/^@+/, '');
  text = text.replace(/\/+$/, '');
  return text.toLowerCase();
}

function toReplyToExternalMessageId(
  message: TelegramMessageLike,
): string | null {
  const header = asRecord(message.replyTo);
  if (header) {
    const fromHeader = toExternalMessageId(header.replyToMsgId);
    if (fromHeader) {
      return fromHeader;
    }
  }
  return toExternalMessageId(message.replyToMsgId);
}

type SerializedTelegramReplyTo = {
  messageId: string | null;
  topMessageId: string | null;
  peerId: string | number | null;
  quoteText: string | null;
};

function serializeTelegramReplyTo(
  message: TelegramMessageLike,
): SerializedTelegramReplyTo | null {
  const header = asRecord(message.replyTo);
  const messageId =
    toExternalMessageId(header?.replyToMsgId) ??
    toExternalMessageId(message.replyToMsgId);
  const topMessageId = toExternalMessageId(header?.replyToTopId);
  const peerId = serializeTelegramValue(header?.replyToPeerId);
  const quoteText =
    typeof header?.quoteText === 'string' && header.quoteText.trim().length > 0
      ? header.quoteText
      : null;
  if (!messageId && !topMessageId && peerId == null && !quoteText) {
    return null;
  }
  return {
    messageId,
    topMessageId,
    peerId,
    quoteText,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  return value as Record<string, unknown>;
}

function toExternalMessageId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === 'bigint' && value > 0n) {
    return value.toString();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  const text = integerObjectText(value);
  return text !== null && /^[1-9]\d*$/.test(text) ? text : null;
}

function toMessageText(message: TelegramMessageLike): string | null {
  const value =
    typeof message.message === 'string' ? message.message : message.text;
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * A Telegram message date: a `Date`, Unix seconds or milliseconds, or an ISO
 * string. Null when the value is none of them.
 */
export function telegramDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const millis = value < UNIX_SECONDS_UPPER_BOUND ? value * 1000 : value;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function serializeTelegramValue(value: unknown): string | number | null {
  if (typeof value === 'number' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  return integerObjectText(value);
}

/**
 * The decimal text of an integer object such as teleproto's `BigInteger`
 * ids (an object with its own `toString` that prints an integer); null for
 * any other object, so a plain object never becomes `[object Object]`.
 */
export function integerObjectText(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const toText: unknown = Reflect.get(value, 'toString');
  if (typeof toText !== 'function' || toText === Object.prototype.toString) {
    return null;
  }
  const text: unknown = Reflect.apply(toText, value, []);
  return typeof text === 'string' && /^-?\d+$/.test(text.trim())
    ? text.trim()
    : null;
}

/** A TELEGRAM source with a channel id, normalized for the client. */
export function toTelegramSource(source: Source): TelegramSource | null {
  if (
    source.type !== SourceType.TELEGRAM ||
    source.externalId === null ||
    source.externalId.trim().length === 0
  ) {
    return null;
  }
  return {
    ...source,
    externalId: normalizeTelegramChannelExternalId(source.externalId),
  };
}
