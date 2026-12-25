import { OfficialAlertLevel, OfficialAlertType } from '../common/enums';
import {
  OfficialAlertCoverage,
  officialAlertPublicId,
} from './official-alert-coverage';
import { OfficialRegionAlert } from './official-region-alert.interface';

export interface PublicOfficialActiveAlert {
  type: OfficialAlertType;
  alertLevel: OfficialAlertLevel;
  lastUpdate: string | null;
}

/**
 * Client-facing shape of an official alert. The provider's region code is
 * replaced by an opaque id; the map uses `coverage` (our region UUIDs).
 */
export interface PublicOfficialAlert {
  id: string;
  alertType: OfficialAlertType;
  alertLevel: OfficialRegionAlert['alertLevel'];
  color: string;
  label: string;
  active: boolean;
  updatedAt: string;
  version: number;
  activeAlerts: PublicOfficialActiveAlert[];
  paintTargetRegionIds: string[];
  coverage: OfficialAlertCoverage[];
}

export function toPublicOfficialAlert(
  alert: OfficialRegionAlert,
  coverage: OfficialAlertCoverage[],
): PublicOfficialAlert {
  return {
    id: officialAlertPublicId(alert.regionCode),
    alertType: alert.alertType,
    alertLevel: alert.alertLevel,
    color: alert.color,
    label: alert.label,
    active: alert.active,
    updatedAt: alert.updatedAt.toISOString(),
    version: alert.version,
    activeAlerts: alert.activeAlerts.map((item) => ({
      type: item.type,
      alertLevel: item.alertLevel,
      lastUpdate: item.lastUpdate,
    })),
    paintTargetRegionIds: coverage.map((item) => item.regionId),
    coverage,
  };
}
