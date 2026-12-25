import { z } from 'zod';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import { OfficialAlertChange } from '../official-region-alert.interface';

const demoTimelineEventSchema = z
  .object({
    /** Offset from the start of each loop, in seconds. */
    atSec: z.number().int().nonnegative(),
    regionCode: z.string().trim().min(1),
    alertType: z.enum(OfficialAlertType),
    level: z.enum(OfficialAlertLevel).optional(),
    active: z.boolean(),
  })
  .refine((event) => !event.active || event.level !== undefined, {
    message: 'level is required when active is true',
    path: ['level'],
  });

const demoTimelineSchema = z.object({
  events: z.array(demoTimelineEventSchema).min(1),
});

export type DemoTimelineEvent = z.infer<typeof demoTimelineEventSchema>;

/**
 * A scripted official alert timeline that repeats every loop. Each
 * (region, alert type) pair is a track; a track's state at any offset is its
 * latest event at or before that offset, and it is inactive before its first
 * event of the loop.
 */
export interface DemoOfficialAlertTimeline {
  /** Sorted by `atSec`; ties keep file order. */
  events: DemoTimelineEvent[];
}

export function parseDemoOfficialAlertTimeline(
  raw: unknown,
): DemoOfficialAlertTimeline {
  const parsed = demoTimelineSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid demo official alert timeline: ${parsed.error.message}`,
    );
  }
  const events = parsed.data.events
    .map((event, index) => ({ event, index }))
    .sort(
      (left, right) =>
        left.event.atSec - right.event.atSec || left.index - right.index,
    )
    .map(({ event }) => event);
  return { events };
}

/**
 * Desired state of every track at `offsetSec` within the loop, as provider
 * changes stamped with `at`. Applying them is idempotent, so the provider can
 * send the full desired state on every tick.
 */
export function demoTimelineStateAt(
  timeline: DemoOfficialAlertTimeline,
  offsetSec: number,
  at: Date,
): OfficialAlertChange[] {
  const tracks = new Map<string, OfficialAlertChange>();
  for (const event of timeline.events) {
    const key = trackKey(event);
    if (event.atSec > offsetSec) {
      if (!tracks.has(key)) {
        tracks.set(key, inactive(event, at));
      }
      continue;
    }
    tracks.set(key, {
      regionCode: event.regionCode,
      alertType: event.alertType,
      level: event.active ? (event.level ?? null) : null,
      active: event.active,
      occurredAt: at,
    });
  }
  return [...tracks.values()];
}

/**
 * Seconds from `offsetSec` until the next moment the desired state can
 * change: the next event offset inside the loop, or the loop restart.
 */
export function secondsUntilNextDemoBoundary(
  timeline: DemoOfficialAlertTimeline,
  offsetSec: number,
  loopSec: number,
): number {
  const next = timeline.events.find(
    (event) => event.atSec > offsetSec && event.atSec < loopSec,
  );
  return (next?.atSec ?? loopSec) - offsetSec;
}

/** Events at or after the loop length never fire; reported once at start. */
export function demoEventsOutsideLoop(
  timeline: DemoOfficialAlertTimeline,
  loopSec: number,
): DemoTimelineEvent[] {
  return timeline.events.filter((event) => event.atSec >= loopSec);
}

function trackKey(event: DemoTimelineEvent): string {
  return `${event.regionCode}|${event.alertType}`;
}

function inactive(event: DemoTimelineEvent, at: Date): OfficialAlertChange {
  return {
    regionCode: event.regionCode,
    alertType: event.alertType,
    level: null,
    active: false,
    occurredAt: at,
  };
}
