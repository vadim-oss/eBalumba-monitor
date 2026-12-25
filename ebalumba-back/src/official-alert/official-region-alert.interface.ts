import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';

/** One concurrent official alert of a region. */
export interface OfficialActiveAlertItem {
  type: OfficialAlertType;
  alertLevel: OfficialAlertLevel;
  /** ISO timestamp of the provider event that set the current level. */
  lastUpdate: string | null;
}

/**
 * A single provider-reported change: one alert type turning on (with a
 * level) or off in one region. Both the demo timeline and the webhook
 * provider produce this shape.
 */
export interface OfficialAlertChange {
  /** `regions.official_region_code` of the affected region. */
  regionCode: string;
  alertType: OfficialAlertType;
  /** Required when `active` is true; ignored otherwise. */
  level: OfficialAlertLevel | null;
  active: boolean;
  occurredAt: Date;
}

/**
 * ISO time of the latest applied change of each alert type in one region
 * (activation, level change or clear): a later delivery of an older change
 * of that type is a late or replayed one.
 */
export type OfficialAlertTypeWatermarks = Partial<
  Record<OfficialAlertType, string>
>;

/** Aggregated state of one region, as persisted in `official_region_alerts`. */
export interface OfficialAlertState {
  regionCode: string;
  regionName: string;
  alertType: OfficialAlertType;
  /** Aggregated severity across activeAlerts; null when inactive. */
  alertLevel: OfficialAlertLevel | null;
  active: boolean;
  activeAlerts: OfficialActiveAlertItem[];
  /** Absent means no change of any type was recorded yet. */
  typeUpdatedAt?: OfficialAlertTypeWatermarks;
  updatedAt: Date;
}

export interface OfficialRegionAlert extends OfficialAlertState {
  color: string;
  label: string;
  /**
   * Official region codes that receive map fill for this alert: the region
   * itself, the communities it covers and the state used for the overview.
   */
  paintTargetCodes: string[];
  version: number;
}
