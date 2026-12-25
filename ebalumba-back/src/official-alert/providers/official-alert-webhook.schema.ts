import { z } from 'zod';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import { OfficialAlertChange } from '../official-region-alert.interface';
import {
  isWithinFutureSkew,
  MAX_FUTURE_SKEW_MS,
} from '../../common/max-future-skew';

/** Upper bound per request; a full country update fits comfortably. */
export const OFFICIAL_ALERT_WEBHOOK_MAX_ITEMS = 500;

/**
 * Types a provider may report. UNKNOWN is the internal sentinel for a region
 * without active alerts and for unrecognized stored values, never a type an
 * alerting system raises; CUSTOM is in the catalogue ("Other alert").
 */
const providerAlertTypeSchema = z
  .enum(OfficialAlertType)
  .exclude([OfficialAlertType.UNKNOWN]);

function officialAlertWebhookItemSchema(now: Date) {
  return z
    .object({
      regionCode: z.string().trim().min(1).max(64),
      alertType: providerAlertTypeSchema,
      level: z.enum(OfficialAlertLevel).nullable().optional(),
      active: z.boolean(),
      occurredAt: z.iso
        .datetime({ offset: true })
        .refine((value) => isWithinFutureSkew(new Date(value), now), {
          // A later time would hold back every real change of that type
          // until the clock reaches it.
          message: `occurredAt is more than ${MAX_FUTURE_SKEW_MS / 60_000} minutes in the future`,
        }),
    })
    .refine((item) => !item.active || Boolean(item.level), {
      message: 'level is required when active is true',
      path: ['level'],
    });
}

/** The webhook body schema, with `now` as the reference for `occurredAt`. */
export function officialAlertWebhookPayloadSchema(now = new Date()) {
  return z
    .array(officialAlertWebhookItemSchema(now))
    .min(1)
    .max(OFFICIAL_ALERT_WEBHOOK_MAX_ITEMS);
}

export type OfficialAlertWebhookParseResult =
  { ok: true; changes: OfficialAlertChange[] } | { ok: false; message: string };

/** Parses a JSON webhook body into provider changes. */
export function parseOfficialAlertWebhookBody(
  rawBody: string,
  now = new Date(),
): OfficialAlertWebhookParseResult {
  let json: unknown;
  try {
    json = JSON.parse(rawBody) as unknown;
  } catch {
    return { ok: false, message: 'Body is not valid JSON' };
  }
  const parsed = officialAlertWebhookPayloadSchema(now).safeParse(json);
  if (!parsed.success) {
    return { ok: false, message: z.prettifyError(parsed.error) };
  }
  return {
    ok: true,
    changes: parsed.data.map((item) => ({
      regionCode: item.regionCode,
      alertType: item.alertType,
      level: item.active ? (item.level ?? null) : null,
      active: item.active,
      occurredAt: new Date(item.occurredAt),
    })),
  };
}
