import { createHmac, timingSafeEqual } from 'crypto';

export const OFFICIAL_ALERT_WEBHOOK_SIGNATURE_HEADER = 'x-signature';
export const OFFICIAL_ALERT_WEBHOOK_TIMESTAMP_HEADER = 'x-timestamp';
/** Requests signed further than this from the server clock are rejected. */
export const OFFICIAL_ALERT_WEBHOOK_REPLAY_WINDOW_SEC = 5 * 60;

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const UNIX_SECONDS = /^\d{1,12}$/;

export type OfficialAlertWebhookSignatureFailure =
  | 'missing_headers'
  | 'malformed_timestamp'
  | 'stale_timestamp'
  | 'invalid_signature';

export type OfficialAlertWebhookSignatureVerdict =
  | { valid: true }
  | { valid: false; reason: OfficialAlertWebhookSignatureFailure };

/**
 * Hex HMAC-SHA256 over `${timestamp}.${rawBody}`. Binding the timestamp into
 * the signed string is what makes the replay window enforceable.
 */
export function signOfficialAlertWebhook(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
}

export function verifyOfficialAlertWebhookSignature(input: {
  secret: string;
  rawBody: string;
  signature: string | undefined;
  timestamp: string | undefined;
  now: Date;
  replayWindowSec?: number;
}): OfficialAlertWebhookSignatureVerdict {
  const signature = input.signature?.trim().replace(/^sha256=/i, '');
  const timestamp = input.timestamp?.trim();
  if (!signature || !timestamp) {
    return { valid: false, reason: 'missing_headers' };
  }
  if (!UNIX_SECONDS.test(timestamp)) {
    return { valid: false, reason: 'malformed_timestamp' };
  }

  const windowSec =
    input.replayWindowSec ?? OFFICIAL_ALERT_WEBHOOK_REPLAY_WINDOW_SEC;
  const skewSec = Math.abs(input.now.getTime() / 1000 - Number(timestamp));
  if (skewSec > windowSec) {
    return { valid: false, reason: 'stale_timestamp' };
  }

  if (!SHA256_HEX.test(signature)) {
    return { valid: false, reason: 'invalid_signature' };
  }
  const expected = Buffer.from(
    signOfficialAlertWebhook(input.secret, timestamp, input.rawBody),
    'hex',
  );
  const received = Buffer.from(signature, 'hex');
  return timingSafeEqual(expected, received)
    ? { valid: true }
    : { valid: false, reason: 'invalid_signature' };
}
