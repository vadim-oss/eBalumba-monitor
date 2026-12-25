import { ClaimLocationSource, RegionType } from '../common/enums';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import {
  geoUsagePattern,
  type GeoUsagePattern,
  type PlaceholderUsage,
} from './geo-usage-pattern';
import type { VerifiedExperienceHit } from './verified-experience-hit';

export const PARENT_USAGE_CONFLICT = 'PARENT_USAGE_CONFLICT';
export const PARENT_COVERAGE_NOT_PROVEN = 'PARENT_COVERAGE_NOT_PROVEN';

/**
 * Which unused query placeholders are proven parents covered by a used
 * descendant. Pure. `consensus` and `conflictCandidates` are
 * integrity-filtered, version-compatible VERIFIED neighbours only: the core
 * filters before the resolver runs, so a dropped hit neither proves coverage
 * nor creates a conflict.
 *
 * A parent P is covered only when all hold:
 * 1. P is mentioned, resolved, not a COUNTRY, in a state group, and every
 *    occurrence is CURRENT;
 * 2–3. a query descendant D of P (proven relation) carries a transferred
 *    CURRENT claim;
 * 4–6. every consensus neighbour has P and D with the same keys and types,
 *    the relation P → D, P unused (CURRENT-only occurrences) and D used by a
 *    CURRENT claim;
 * 7. no conflict candidate uses P as a claim (PARENT_USAGE_CONFLICT).
 * Anything else stays uncovered (the resolver reports UNUSED_LOC).
 */
export function geoParentCoverage(input: {
  queryPlaceholders: LocationPlaceholderMapping;
  unusedKeys: readonly string[];
  currentTargets: ReadonlySet<string>;
  consensus: readonly VerifiedExperienceHit[];
  conflictCandidates: readonly VerifiedExperienceHit[];
}): { covered: Set<string>; reasons: string[] } {
  const covered = new Set<string>();
  const reasons = new Set<string>();
  const query = geoUsagePattern({
    claimSkeleton: [],
    locationPlaceholders: input.queryPlaceholders,
  });
  const neighbours = input.consensus.map(patternOf);
  const conflicts = input.conflictCandidates.map(patternOf);
  for (const parent of input.unusedKeys) {
    const queryParent = usage(query, parent);
    if (
      !queryParent ||
      !coverableParent(queryParent, input.queryPlaceholders[parent])
    ) {
      continue;
    }
    const descendants = query.relations
      .filter(
        (relation) =>
          relation.ancestor === parent &&
          input.currentTargets.has(relation.descendant),
      )
      .map((relation) => relation.descendant);
    if (descendants.length === 0) {
      continue;
    }
    if (
      conflicts.some((pattern) => usage(pattern, parent)?.referenced === true)
    ) {
      reasons.add(PARENT_USAGE_CONFLICT);
      continue;
    }
    const proven =
      neighbours.length > 0 &&
      descendants.some((descendant) =>
        neighbours.every((pattern) =>
          neighbourAgrees(
            pattern,
            queryParent,
            usage(query, descendant),
            parent,
            descendant,
          ),
        ),
      );
    if (proven) {
      covered.add(parent);
    } else {
      reasons.add(PARENT_COVERAGE_NOT_PROVEN);
    }
  }
  return { covered, reasons: [...reasons] };
}

function patternOf(hit: VerifiedExperienceHit): GeoUsagePattern {
  return geoUsagePattern({
    claimSkeleton: Array.isArray(hit.claimSkeleton)
      ? (hit.claimSkeleton as ClaimSkeletonItem[])
      : [],
    locationPlaceholders:
      hit.locationPlaceholders &&
      typeof hit.locationPlaceholders === 'object' &&
      !Array.isArray(hit.locationPlaceholders)
        ? (hit.locationPlaceholders as LocationPlaceholderMapping)
        : {},
  });
}

function usage(
  pattern: GeoUsagePattern,
  key: string,
): PlaceholderUsage | undefined {
  return pattern.placeholders.find((item) => item.key === key);
}

function currentOnly(item: PlaceholderUsage): boolean {
  return (
    item.occurrenceProvenance.length === 1 &&
    item.occurrenceProvenance[0] === ClaimLocationSource.CURRENT
  );
}

function coverableParent(
  item: PlaceholderUsage,
  meta: LocationPlaceholderMapping[string] | undefined,
): boolean {
  return (
    !!meta &&
    meta.unresolved !== true &&
    !!meta.regionId &&
    item.regionType != null &&
    item.regionType !== RegionType.COUNTRY &&
    item.stateGroup != null &&
    currentOnly(item)
  );
}

function neighbourAgrees(
  pattern: GeoUsagePattern,
  queryParent: PlaceholderUsage,
  queryDescendant: PlaceholderUsage | undefined,
  parent: string,
  descendant: string,
): boolean {
  const donorParent = usage(pattern, parent);
  const donorDescendant = usage(pattern, descendant);
  return (
    !!queryDescendant &&
    !!donorParent &&
    !!donorDescendant &&
    donorParent.regionType === queryParent.regionType &&
    donorParent.referenced === false &&
    currentOnly(donorParent) &&
    donorDescendant.regionType === queryDescendant.regionType &&
    donorDescendant.referencedBy.includes(ClaimLocationSource.CURRENT) &&
    pattern.relations.some(
      (relation) =>
        relation.ancestor === parent && relation.descendant === descendant,
    )
  );
}
