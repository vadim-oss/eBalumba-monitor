import { normalizeTelegramChannelExternalId } from '../../source/adapters/telegram-message.mapper';
import {
  canonicalTelegramChannelId,
  firstCanonicalChannelId,
  isRuntimeUuid,
} from '../../source/telegram-channel-id';

export { canonicalTelegramChannelId, firstCanonicalChannelId, isRuntimeUuid };

const CHANNEL_NAMESPACE = /^tg:channel:\d+$/;
const EXTERNAL_NAMESPACE = /^tg:external:(.+)$/;

/** null, `tg:channel:<digits>`, or `tg:external:<already-normalized id>`. */
export function isCanonicalSourceNamespace(value: unknown): boolean {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'string') {
    return false;
  }
  if (CHANNEL_NAMESPACE.test(value)) {
    return true;
  }
  const external = EXTERNAL_NAMESPACE.exec(value);
  const id = external?.[1];
  if (!id || isRuntimeUuid(id)) {
    return false;
  }
  return normalizeTelegramChannelExternalId(id) === id;
}

/**
 * One namespace for a Telegram channel identity.
 * Numeric channel id wins as `tg:channel:<id>`.
 * Otherwise `tg:external:<normalized externalId>`.
 * Neither identity → null. Never `tg:unknown` and never a Source UUID.
 */
export function resolveSourceNamespace(input: {
  channelIdentity?: unknown;
  externalId?: string | null;
}): string | null {
  const channelId = canonicalTelegramChannelId(input.channelIdentity);
  if (channelId) {
    return `tg:channel:${channelId}`;
  }
  const externalId = usableExternalId(input.externalId);
  if (externalId) {
    return `tg:external:${externalId}`;
  }
  return null;
}

/**
 * The canonical channel id of a stored Telegram payload: the structural
 * channel id fields first (top level, then provenance), then the numeric
 * `peerId` values and the provenance source identity; a value counts only
 * as the string, number or bigint it already is (never through
 * `toString()`).
 */
export function telegramChannelIdentityFromPayload(
  payload: unknown,
): string | null {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }
  const provenance = asRecord(record.provenance);
  return firstCanonicalChannelId(
    record.telegramChannelId,
    record.channelId,
    provenance?.telegramChannelId,
    provenance?.channelId,
    record.peerId,
    provenance?.peerId,
    record.provenanceSourceIdentity,
  );
}

function usableExternalId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = normalizeTelegramChannelExternalId(value);
  if (!normalized || isRuntimeUuid(normalized)) {
    return null;
  }
  return normalized;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
