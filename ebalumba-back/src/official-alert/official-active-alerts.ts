import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import { OFFICIAL_ALERT_TYPE_PRIORITY } from './official-alert.colors';
import { OfficialAlertLevelNormalizer } from './official-alert-level';
import {
  OfficialActiveAlertItem,
  OfficialAlertChange,
} from './official-region-alert.interface';

/** Region-wide values derived from the concurrent `activeAlerts` list. */
export interface OfficialAlertAggregate {
  active: boolean;
  /** null when there are no active alerts for the region. */
  alertLevel: OfficialAlertLevel | null;
  alertType: OfficialAlertType;
}

const OFFICIAL_ALERT_TYPES = new Set<string>(Object.values(OfficialAlertType));

/** Maps a stored or provider type string onto the enum; unknown → UNKNOWN. */
export function toOfficialAlertType(
  value: string | null | undefined,
): OfficialAlertType {
  if (!value) {
    return OfficialAlertType.UNKNOWN;
  }
  const normalized = value.trim().toUpperCase();
  return OFFICIAL_ALERT_TYPES.has(normalized)
    ? (normalized as OfficialAlertType)
    : OfficialAlertType.UNKNOWN;
}

/** Highest-priority type among concurrent alerts (see OFFICIAL_ALERT_TYPE_PRIORITY). */
function pickPrimaryAlertType(types: OfficialAlertType[]): OfficialAlertType {
  if (types.length === 0) {
    return OfficialAlertType.UNKNOWN;
  }
  for (const candidate of OFFICIAL_ALERT_TYPE_PRIORITY) {
    if (types.includes(candidate)) {
      return candidate;
    }
  }
  return types[0] ?? OfficialAlertType.UNKNOWN;
}

/**
 * RED when at least one alert is Red, YELLOW when alerts exist but are all
 * Yellow, null when the region has no active alerts.
 */
export function aggregateOfficialAlertLevel(
  alerts: OfficialActiveAlertItem[],
): OfficialAlertLevel | null {
  if (alerts.length === 0) {
    return null;
  }
  return alerts.some((alert) => alert.alertLevel === OfficialAlertLevel.RED)
    ? OfficialAlertLevel.RED
    : OfficialAlertLevel.YELLOW;
}

/**
 * Derives `active`, `alertLevel` and the primary `alertType` from the
 * concurrent alerts of one region.
 *
 * Type outranks level: the primary type is the highest-priority type among all
 * active alerts regardless of severity, so a Yellow RADIATION alert is never
 * hidden behind a Red INFO one. `alertLevel` stays the region-wide aggregate
 * (RED when any alert is Red).
 */
export function aggregateActiveAlerts(
  alerts: OfficialActiveAlertItem[],
): OfficialAlertAggregate {
  const alertLevel = aggregateOfficialAlertLevel(alerts);
  if (alertLevel === null) {
    return {
      active: false,
      alertLevel: null,
      alertType: OfficialAlertType.UNKNOWN,
    };
  }

  return {
    active: true,
    alertLevel,
    alertType: pickPrimaryAlertType(alerts.map((alert) => alert.type)),
  };
}

/**
 * Adds or updates one alert of the given type, keeping its position in the
 * list. Position stability matters: the persisted JSONB is compared verbatim
 * for change detection, so reordering would cause spurious version bumps.
 */
export function upsertActiveAlertItem(
  alerts: OfficialActiveAlertItem[],
  item: OfficialActiveAlertItem,
): OfficialActiveAlertItem[] {
  const index = alerts.findIndex((alert) => alert.type === item.type);
  if (index < 0) {
    return [...alerts, item];
  }
  const next = [...alerts];
  next[index] = item;
  return next;
}

/** Removes every alert of the given type. */
export function removeActiveAlertItemsOfType(
  alerts: OfficialActiveAlertItem[],
  type: OfficialAlertType,
): OfficialActiveAlertItem[] {
  return alerts.filter((alert) => alert.type !== type);
}

/**
 * Applies one provider change to the concurrent alerts of its region.
 *
 * Re-activating a type at the level it already has, or clearing a type that
 * is not active, returns the input list unchanged (same reference), so
 * providers may repeat their desired state without producing new versions.
 *
 * A change that `occurredAt` before the stored `lastUpdate` of its type is a
 * late or replayed delivery and leaves the list unchanged as well: the
 * current level is never rolled back by it. A change at exactly the stored
 * time is applied. A cleared type leaves no item to compare against; a late
 * activation older than that clear is rejected by the caller, which drops
 * every change older than the latest applied change of the same type in the
 * region (`typeUpdatedAt`) before folding (`OfficialAlertService`).
 */
export function applyOfficialAlertChange(
  alerts: OfficialActiveAlertItem[],
  change: OfficialAlertChange,
): OfficialActiveAlertItem[] {
  const existing = alerts.find((alert) => alert.type === change.alertType);
  if (existing && occurredBeforeStored(change, existing)) {
    return alerts;
  }
  if (!change.active || change.level === null) {
    return existing
      ? removeActiveAlertItemsOfType(alerts, change.alertType)
      : alerts;
  }
  if (existing?.alertLevel === change.level) {
    return alerts;
  }
  return upsertActiveAlertItem(alerts, {
    type: change.alertType,
    alertLevel: change.level,
    lastUpdate: change.occurredAt.toISOString(),
  });
}

function occurredBeforeStored(
  change: OfficialAlertChange,
  existing: OfficialActiveAlertItem,
): boolean {
  if (!existing.lastUpdate) {
    return false;
  }
  const stored = Date.parse(existing.lastUpdate);
  return Number.isFinite(stored) && change.occurredAt.getTime() < stored;
}

/**
 * Re-normalizes alerts read back from JSONB: entries with an unknown level
 * are dropped, extra properties are not carried over.
 */
export function normalizeStoredActiveAlerts(
  alerts: OfficialActiveAlertItem[] | null | undefined,
  levels: OfficialAlertLevelNormalizer,
): OfficialActiveAlertItem[] {
  if (!alerts || alerts.length === 0) {
    return [];
  }
  const result: OfficialActiveAlertItem[] = [];
  for (const alert of alerts) {
    const alertLevel = levels.normalize(alert.alertLevel, {
      source: 'stored_active_alerts',
      type: alert.type,
    });
    if (!alertLevel) {
      continue;
    }
    result.push({
      type: toOfficialAlertType(alert.type),
      alertLevel,
      lastUpdate:
        typeof alert.lastUpdate === 'string' && alert.lastUpdate.length > 0
          ? alert.lastUpdate
          : null,
    });
  }
  return result;
}
