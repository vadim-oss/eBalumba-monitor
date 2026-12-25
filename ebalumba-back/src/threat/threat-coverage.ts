import { ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { RegionType, ThreatScope } from '../common/enums';

/**
 * Subquery: the COUNTRY ancestors of the regions bound to `:...regionIds`
 * (a selected country is its own ancestor). Walks `parent_id` upwards; UNION
 * ends the walk even on a cyclic hierarchy.
 */
export const SELECTED_REGION_COUNTRY_IDS_SQL = `
  WITH RECURSIVE selected_ancestry AS (
    SELECT selected.id, selected.parent_id, selected.type
    FROM regions selected
    WHERE selected.id IN (:...regionIds)
    UNION
    SELECT ancestor.id, ancestor.parent_id, ancestor.type
    FROM regions ancestor
    JOIN selected_ancestry ON ancestor.id = selected_ancestry.parent_id
  )
  SELECT selected_ancestry.id
  FROM selected_ancestry
  WHERE selected_ancestry.type = '${RegionType.COUNTRY}'`;

/**
 * Restricts a threat event query to the events that concern the selected
 * regions: their own community/state/country events, the country-wide events
 * of the selected regions' country, and the state-wide events of a selected
 * region's coverage parent (seeded from `coverageParentCode`: Arcadia City is
 * covered by Lakeshire). A community-scoped event of the coverage parent does
 * not match.
 */
export function applySelectedRegionEventFilter<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  regionIds: string[],
  eventAlias = 'event',
): void {
  if (regionIds.length === 0) {
    return;
  }
  qb.andWhere(
    `(
      "${eventAlias}"."community_id" IN (:...regionIds)
      OR "${eventAlias}"."state_id" IN (:...regionIds)
      OR "${eventAlias}"."country_id" IN (:...regionIds)
      OR (
        "${eventAlias}"."scope_type" = :countryScope
        AND "${eventAlias}"."country_id" IN (${SELECTED_REGION_COUNTRY_IDS_SQL})
      )
      OR (
        "${eventAlias}"."scope_type" = :coverageScope
        AND "${eventAlias}"."community_id" IS NULL
        AND "${eventAlias}"."state_id" IN (
          SELECT coverage.threat_coverage_parent_id
          FROM regions coverage
          WHERE coverage.id IN (:...regionIds)
            AND coverage.threat_coverage_parent_id IS NOT NULL
        )
      )
    )`,
    {
      regionIds,
      coverageScope: ThreatScope.STATE,
      countryScope: ThreatScope.COUNTRY,
    },
  );
}
