import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import {
  OFFICIAL_ALERT_WEBHOOK_MAX_ITEMS,
  OfficialAlertWebhookParseResult,
  parseOfficialAlertWebhookBody,
} from './official-alert-webhook.schema';
import { MAX_FUTURE_SKEW_MS } from '../../common/max-future-skew';

const OCCURRED_AT = '2026-10-06T11:59:30Z';

function body(items: Record<string, unknown>[]): string {
  return JSON.stringify(items);
}

function failureMessage(result: OfficialAlertWebhookParseResult): string {
  if (result.ok) {
    throw new Error('expected the body to be rejected');
  }
  return result.message;
}

function raise(overrides: Record<string, unknown> = {}) {
  return {
    regionCode: 'LAKESHIRE',
    alertType: OfficialAlertType.SEVERE_WEATHER,
    level: OfficialAlertLevel.RED,
    active: true,
    occurredAt: OCCURRED_AT,
    ...overrides,
  };
}

describe('parseOfficialAlertWebhookBody', () => {
  it('maps a valid change list onto provider changes', () => {
    const result = parseOfficialAlertWebhookBody(
      body([
        raise(),
        raise({ alertType: 'FLOOD', active: false, level: null }),
      ]),
    );

    expect(result).toEqual({
      ok: true,
      changes: [
        {
          regionCode: 'LAKESHIRE',
          alertType: OfficialAlertType.SEVERE_WEATHER,
          level: OfficialAlertLevel.RED,
          active: true,
          occurredAt: new Date(OCCURRED_AT),
        },
        {
          regionCode: 'LAKESHIRE',
          alertType: OfficialAlertType.FLOOD,
          level: null,
          active: false,
          occurredAt: new Date(OCCURRED_AT),
        },
      ],
    });
  });

  it('accepts CUSTOM, which the catalogue labels as another alert', () => {
    const result = parseOfficialAlertWebhookBody(
      body([raise({ alertType: OfficialAlertType.CUSTOM })]),
    );

    expect(result.ok).toBe(true);
  });

  it('rejects UNKNOWN, the internal sentinel for no active alert', () => {
    const result = parseOfficialAlertWebhookBody(
      body([raise({ alertType: OfficialAlertType.UNKNOWN })]),
    );

    expect(failureMessage(result)).toMatch(/alertType/);
  });

  it('requires a level on an active change and drops it on a clear', () => {
    expect(
      failureMessage(
        parseOfficialAlertWebhookBody(body([raise({ level: null })])),
      ),
    ).toMatch(/level is required/);

    const cleared = parseOfficialAlertWebhookBody(
      body([raise({ active: false, level: OfficialAlertLevel.RED })]),
    );
    expect(cleared).toMatchObject({ ok: true, changes: [{ level: null }] });
  });

  it('rejects an occurredAt more than the allowed skew in the future', () => {
    const now = new Date('2026-10-06T12:00:00Z');
    const withinSkew = new Date(
      now.getTime() + MAX_FUTURE_SKEW_MS,
    ).toISOString();
    const beyondSkew = new Date(
      now.getTime() + MAX_FUTURE_SKEW_MS + 1_000,
    ).toISOString();

    expect(
      parseOfficialAlertWebhookBody(
        body([raise({ occurredAt: withinSkew })]),
        now,
      ).ok,
    ).toBe(true);
    expect(
      failureMessage(
        parseOfficialAlertWebhookBody(
          body([raise({ occurredAt: beyondSkew })]),
          now,
        ),
      ),
    ).toContain('in the future');
  });

  it('rejects a body that is not JSON, empty, or over the item limit', () => {
    expect(parseOfficialAlertWebhookBody('not json')).toEqual({
      ok: false,
      message: 'Body is not valid JSON',
    });
    expect(parseOfficialAlertWebhookBody('[]').ok).toBe(false);
    expect(
      parseOfficialAlertWebhookBody(
        body(
          Array.from({ length: OFFICIAL_ALERT_WEBHOOK_MAX_ITEMS + 1 }, raise),
        ),
      ).ok,
    ).toBe(false);
  });
});
