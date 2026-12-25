import { ClaimLocationSource, RegionType } from '../common/enums';
import {
  occurrencesOf,
  type ClaimSkeletonItem,
  type LocationPlaceholderMapping,
  type LocationPlaceholderMeta,
} from './claim-skeleton';

/** How one experience uses one of its placeholders. */
export interface PlaceholderUsage {
  key: string;
  regionType: RegionType | null;
  stateGroup: number | null;
  /** Some skeleton item targets this placeholder. */
  referenced: boolean;
  /** Location sources of the skeleton items that target it, sorted, unique. */
  referencedBy: ClaimLocationSource[];
  /** Provenance of its occurrences in the representation, sorted, unique. */
  occurrenceProvenance: ClaimLocationSource[];
}

/**
 * Deterministic geo usage of one experience (or of a query, with an empty
 * skeleton): which placeholders it has, which its skeleton uses, and the
 * proven administrative relations between them. Pure.
 */
export interface GeoUsagePattern {
  placeholders: PlaceholderUsage[];
  relations: Array<{ ancestor: string; descendant: string }>;
}

const SOURCE_ORDER = [
  ClaimLocationSource.CURRENT,
  ClaimLocationSource.REPLY,
  ClaimLocationSource.DEFAULT,
];

function sortedSources(
  values: Iterable<ClaimLocationSource>,
): ClaimLocationSource[] {
  const set = new Set(values);
  return SOURCE_ORDER.filter((source) => set.has(source));
}

/**
 * Relation `ancestor → descendant` is proven when both are resolved, share a
 * non-null state group, the ancestor is not a COUNTRY and its region is in the
 * descendant's administrative `ancestorIds`.
 */
export function geoUsagePattern(input: {
  claimSkeleton: readonly ClaimSkeletonItem[];
  locationPlaceholders: LocationPlaceholderMapping;
}): GeoUsagePattern {
  const referencedBy = skeletonReferences(input.claimSkeleton);
  const keys = Object.keys(input.locationPlaceholders).sort();
  const placeholders = keys.map((key): PlaceholderUsage => {
    const meta = input.locationPlaceholders[key];
    const sources = referencedBy.get(key) ?? [];
    return {
      key,
      regionType: meta?.regionType ?? null,
      stateGroup: meta?.stateGroup ?? null,
      referenced: sources.length > 0,
      referencedBy: sortedSources(sources),
      occurrenceProvenance: sortedSources(
        occurrencesOf(meta).map((item) => item.provenance),
      ),
    };
  });
  return {
    placeholders,
    relations: provenRelations(keys, input.locationPlaceholders),
  };
}

/** Location sources of the skeleton items, per targeted placeholder. */
function skeletonReferences(
  claimSkeleton: readonly ClaimSkeletonItem[],
): Map<string, ClaimLocationSource[]> {
  const referencedBy = new Map<string, ClaimLocationSource[]>();
  for (const item of claimSkeleton) {
    if (!item?.locationPlaceholder) {
      continue;
    }
    const list = referencedBy.get(item.locationPlaceholder) ?? [];
    list.push(item.locationSource ?? ClaimLocationSource.CURRENT);
    referencedBy.set(item.locationPlaceholder, list);
  }
  return referencedBy;
}

function provenRelations(
  keys: string[],
  mapping: LocationPlaceholderMapping,
): GeoUsagePattern['relations'] {
  const relations: GeoUsagePattern['relations'] = [];
  for (const ancestor of keys) {
    const parent = mapping[ancestor];
    if (!canBeAncestor(parent)) {
      continue;
    }
    for (const descendant of keys) {
      if (
        descendant !== ancestor &&
        descendsFrom(mapping[descendant], parent)
      ) {
        relations.push({ ancestor, descendant });
      }
    }
  }
  return relations;
}

type AncestorCandidate = LocationPlaceholderMeta & {
  regionId: string;
  stateGroup: number;
};

function canBeAncestor(
  parent: LocationPlaceholderMeta | undefined,
): parent is AncestorCandidate {
  return (
    !!parent &&
    parent.unresolved !== true &&
    !!parent.regionId &&
    parent.regionType !== RegionType.COUNTRY &&
    parent.stateGroup != null
  );
}

function descendsFrom(
  child: LocationPlaceholderMeta | undefined,
  parent: AncestorCandidate,
): boolean {
  return (
    !!child &&
    child.unresolved !== true &&
    child.stateGroup === parent.stateGroup &&
    Array.isArray(child.ancestorIds) &&
    child.ancestorIds.includes(parent.regionId)
  );
}
