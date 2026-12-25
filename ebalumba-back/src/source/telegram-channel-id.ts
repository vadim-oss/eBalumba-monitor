import bigInt from 'big-integer';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isRuntimeUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

/**
 * Canonical positive Telegram channel id.
 * Accepts number, bigint, big-integer, numeric string, `-100` marked ids,
 * `telegram:channel:<id>`, and a peer object with `channelId`.
 * Does not call `toString()` on unrecognized objects.
 */
export function canonicalTelegramChannelId(value: unknown): string | null {
  const digits = integerDigits(value);
  if (digits) {
    return channelDigits(digits);
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text || isRuntimeUuid(text)) {
      return null;
    }
    const prefixed = /^telegram:channel:(-?\d+)(?::|$)/i.exec(text);
    if (prefixed) {
      return channelDigits(prefixed[1]);
    }
  }
  const record = asRecord(value);
  if (record && 'channelId' in record) {
    return canonicalTelegramChannelId(record.channelId);
  }
  return null;
}

export function firstCanonicalChannelId(...values: unknown[]): string | null {
  for (const value of values) {
    const channelId = canonicalTelegramChannelId(value);
    if (channelId) {
      return channelId;
    }
  }
  return null;
}

function integerDigits(value: unknown): string | null {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(Math.trunc(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return /^-?\d+$/.test(trimmed) ? trimmed : null;
  }
  if (bigInt.isInstance(value)) {
    return value.toString();
  }
  return null;
}

function channelDigits(raw: string): string | null {
  const text = raw.trim();
  if (/^-100\d+$/.test(text)) {
    const channelId = text.slice(4);
    return channelId.length > 0 ? channelId : null;
  }
  if (/^\d+$/.test(text)) {
    return text;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
