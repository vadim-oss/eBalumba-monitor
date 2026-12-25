import { OfficialAlertType, ThreatType } from '../common/enums';

/** Threat types of the storm family (the generic family root and its sub-types). */
const STORM_FAMILY: readonly ThreatType[] = [
  ThreatType.STORM,
  ThreatType.STORM_WIND,
  ThreatType.STORM_TORNADO,
  ThreatType.STORM_LIGHTNING,
  ThreatType.STORM_HAIL,
];

/** Threat types of the flood family (the second family root and its sub-types). */
const FLOOD_FAMILY: readonly ThreatType[] = [
  ThreatType.FLOOD,
  ThreatType.FLOOD_FLASH,
  ThreatType.FLOOD_COASTAL,
  ThreatType.FLOOD_RIVER,
  ThreatType.FLOOD_SURGE,
];

/**
 * Which unofficial threat types an official all-clear of a given type may end.
 * Types without an official counterpart (outages, road incidents, public
 * safety) are never closed by an official alert.
 */
const OFFICIAL_TO_THREAT_TYPES: Record<
  OfficialAlertType,
  readonly ThreatType[]
> = {
  [OfficialAlertType.SEVERE_WEATHER]: STORM_FAMILY,
  [OfficialAlertType.FLOOD]: FLOOD_FAMILY,
  [OfficialAlertType.WILDFIRE]: [ThreatType.WILDFIRE],
  [OfficialAlertType.HAZMAT]: [ThreatType.HAZMAT],
  [OfficialAlertType.RADIATION]: [ThreatType.RADIATION],
  [OfficialAlertType.INFO]: [],
  [OfficialAlertType.CUSTOM]: [],
  [OfficialAlertType.UNKNOWN]: [],
};

export function threatTypesClosedByOfficialAlert(
  officialAlertType: OfficialAlertType,
): ThreatType[] {
  return [...(OFFICIAL_TO_THREAT_TYPES[officialAlertType] ?? [])];
}
