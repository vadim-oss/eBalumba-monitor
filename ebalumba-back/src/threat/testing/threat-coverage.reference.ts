import { ThreatScope } from '../../common/enums';

export interface ThreatCoverageEvent {
  countryId?: string | null;
  stateId: string | null;
  communityId: string | null;
  scopeType: ThreatScope;
}

export interface ThreatCoverageSelectedRegion {
  id: string;
  threatCoverageParentId: string | null;
  /** The region's COUNTRY ancestor (the SQL walks `parent_id` to find it). */
  countryId?: string | null;
}

function isCountryCoverageEvent(
  event: ThreatCoverageEvent,
  selected: ThreatCoverageSelectedRegion[],
): boolean {
  return (
    event.scopeType === ThreatScope.COUNTRY &&
    event.countryId != null &&
    selected.some(
      (region) =>
        region.countryId === event.countryId || region.id === event.countryId,
    )
  );
}

/**
 * Inherited STATE coverage of a selected region's threatCoverageParentId
 * (seeded from `coverageParentCode`: the city-state `ARCADIA_CITY` is covered
 * by `LAKESHIRE`, so a Lakeshire-wide event also concerns Arcadia City). Only
 * state-wide events count: a COMMUNITY-scoped event of that state does not.
 */
function isInheritedStateCoverageEvent(event: ThreatCoverageEvent): boolean {
  return (
    event.scopeType === ThreatScope.STATE &&
    event.communityId == null &&
    event.stateId != null
  );
}

/**
 * The coverage rule that `applySelectedRegionEventFilter` applies in SQL,
 * stated in plain TypeScript for specs of other code paths that must agree
 * with it; `threat-coverage.pg.integration.spec.ts` runs the SQL itself.
 */
export function eventIsRelevantForSelectedRegions(
  event: ThreatCoverageEvent,
  selected: ThreatCoverageSelectedRegion[],
): boolean {
  if (isCountryCoverageEvent(event, selected)) {
    return true;
  }
  const selectedIds = new Set(selected.map((region) => region.id));
  if (event.communityId && selectedIds.has(event.communityId)) {
    return true;
  }
  if (event.stateId && selectedIds.has(event.stateId)) {
    return true;
  }
  if (!isInheritedStateCoverageEvent(event) || !event.stateId) {
    return false;
  }
  return selected.some(
    (region) => region.threatCoverageParentId === event.stateId,
  );
}
