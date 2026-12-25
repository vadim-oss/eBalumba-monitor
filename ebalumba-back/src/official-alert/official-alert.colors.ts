import { OfficialAlertType } from '../common/enums';

/** Lower index = higher priority (used for map fill + catalog.priority). */
export const OFFICIAL_ALERT_TYPE_PRIORITY: OfficialAlertType[] = [
  OfficialAlertType.RADIATION,
  OfficialAlertType.HAZMAT,
  OfficialAlertType.SEVERE_WEATHER,
  OfficialAlertType.FLOOD,
  OfficialAlertType.WILDFIRE,
  OfficialAlertType.INFO,
  OfficialAlertType.CUSTOM,
  OfficialAlertType.UNKNOWN,
];

export const OFFICIAL_ALERT_COLORS: Record<OfficialAlertType, string> = {
  [OfficialAlertType.UNKNOWN]: '#000000',
  [OfficialAlertType.SEVERE_WEATHER]: '#FF6B6B',
  [OfficialAlertType.FLOOD]: '#2E86DE',
  [OfficialAlertType.WILDFIRE]: '#D35400',
  [OfficialAlertType.HAZMAT]: '#8E44AD',
  [OfficialAlertType.RADIATION]: '#F1C40F',
  [OfficialAlertType.INFO]: '#95A5A6',
  [OfficialAlertType.CUSTOM]: '#9B59B6',
};

export const OFFICIAL_ALERT_LABELS: Record<OfficialAlertType, string> = {
  [OfficialAlertType.UNKNOWN]: 'Unknown alert type',
  [OfficialAlertType.SEVERE_WEATHER]: 'Severe weather warning',
  [OfficialAlertType.FLOOD]: 'Flood warning',
  [OfficialAlertType.WILDFIRE]: 'Wildfire warning',
  [OfficialAlertType.HAZMAT]: 'Hazardous materials warning',
  [OfficialAlertType.RADIATION]: 'Radiation warning',
  [OfficialAlertType.INFO]: 'Information notice',
  [OfficialAlertType.CUSTOM]: 'Other alert',
};

export function officialAlertTypePriorityRank(type: OfficialAlertType): number {
  const index = OFFICIAL_ALERT_TYPE_PRIORITY.indexOf(type);
  return index >= 0 ? index : OFFICIAL_ALERT_TYPE_PRIORITY.length;
}
