import {
  OFFICIAL_ALERT_WEBHOOK_REPLAY_WINDOW_SEC,
  signOfficialAlertWebhook,
  verifyOfficialAlertWebhookSignature,
} from './official-alert-webhook-signature';

const SECRET = 'arcadia-shared-secret';
const NOW = new Date('2026-10-06T12:00:00.000Z');
const TIMESTAMP = String(Math.floor(NOW.getTime() / 1000));
const BODY = JSON.stringify([
  {
    regionCode: 'LAKESHIRE',
    alertType: 'SEVERE_WEATHER',
    level: 'RED',
    active: true,
    occurredAt: '2026-10-06T11:59:30Z',
  },
]);

function verify(overrides: {
  secret?: string;
  rawBody?: string;
  signature?: string | undefined;
  timestamp?: string | undefined;
  now?: Date;
}) {
  return verifyOfficialAlertWebhookSignature({
    secret: overrides.secret ?? SECRET,
    rawBody: overrides.rawBody ?? BODY,
    signature:
      'signature' in overrides
        ? overrides.signature
        : signOfficialAlertWebhook(SECRET, TIMESTAMP, BODY),
    timestamp: 'timestamp' in overrides ? overrides.timestamp : TIMESTAMP,
    now: overrides.now ?? NOW,
  });
}

describe('official alert webhook signature', () => {
  it('signs `${timestamp}.${rawBody}` with HMAC-SHA256 as lowercase hex', () => {
    const signature = signOfficialAlertWebhook(SECRET, TIMESTAMP, BODY);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(signature).not.toBe(signOfficialAlertWebhook(SECRET, '1', BODY));
  });

  it('accepts a valid signature', () => {
    expect(verify({})).toEqual({ valid: true });
  });

  it('accepts the sha256= prefix and upper-case hex', () => {
    const signature = signOfficialAlertWebhook(SECRET, TIMESTAMP, BODY);
    expect(verify({ signature: `sha256=${signature.toUpperCase()}` })).toEqual({
      valid: true,
    });
  });

  it('rejects a signature made with a different secret', () => {
    expect(
      verify({
        signature: signOfficialAlertWebhook('wrong-secret', TIMESTAMP, BODY),
      }),
    ).toEqual({ valid: false, reason: 'invalid_signature' });
  });

  it('rejects a tampered body', () => {
    expect(verify({ rawBody: BODY.replace('RED', 'YELLOW') })).toEqual({
      valid: false,
      reason: 'invalid_signature',
    });
  });

  it('rejects a stale timestamp outside the replay window', () => {
    const later = new Date(
      NOW.getTime() + (OFFICIAL_ALERT_WEBHOOK_REPLAY_WINDOW_SEC + 1) * 1000,
    );
    expect(verify({ now: later })).toEqual({
      valid: false,
      reason: 'stale_timestamp',
    });
  });

  it('rejects a timestamp too far in the future', () => {
    const earlier = new Date(
      NOW.getTime() - (OFFICIAL_ALERT_WEBHOOK_REPLAY_WINDOW_SEC + 1) * 1000,
    );
    expect(verify({ now: earlier }).valid).toBe(false);
  });

  it('accepts a timestamp at the edge of the replay window', () => {
    const edge = new Date(
      NOW.getTime() + OFFICIAL_ALERT_WEBHOOK_REPLAY_WINDOW_SEC * 1000,
    );
    expect(verify({ now: edge })).toEqual({ valid: true });
  });

  it('rejects a replayed request whose timestamp was rewritten', () => {
    const fresh = String(Number(TIMESTAMP) + 600);
    expect(
      verify({
        timestamp: fresh,
        now: new Date(Number(fresh) * 1000),
      }),
    ).toEqual({ valid: false, reason: 'invalid_signature' });
  });

  it('rejects missing headers and malformed values', () => {
    expect(verify({ signature: undefined })).toEqual({
      valid: false,
      reason: 'missing_headers',
    });
    expect(verify({ timestamp: undefined })).toEqual({
      valid: false,
      reason: 'missing_headers',
    });
    expect(verify({ timestamp: '2026-10-06T12:00:00Z' })).toEqual({
      valid: false,
      reason: 'malformed_timestamp',
    });
    expect(verify({ signature: 'not-hex' })).toEqual({
      valid: false,
      reason: 'invalid_signature',
    });
  });
});
