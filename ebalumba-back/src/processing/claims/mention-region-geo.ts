import type { RegionType } from '../../common/enums';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';

/** Persisted geo structure of one region a mention may point to. */
export interface MentionRegionGeo {
  regionType: RegionType;
  /** Typed administrative ancestors along parent_id, root first. */
  ancestors: Array<{ id: string; type: RegionType }>;
  /** Exactly `ancestors.map(id)`. */
  ancestorIds: string[];
  /** The region itself when STATE, else its only STATE ancestor, else null. */
  stateAncestorId: string | null;
}

/**
 * Geo structure of the regions behind a mention (its resolved hit and its
 * candidates), keyed by region id and sorted, so snapshots persist the same
 * proven chain the live mention had. Hits without a proven chain are left out:
 * readers treat a region without geo as unplaceable, never guess one.
 */
export function mentionRegionGeo(
  hits: Array<IndexedLocationPhrase | null | undefined>,
): Record<string, MentionRegionGeo> {
  const byRegion = new Map<string, MentionRegionGeo>();
  for (const hit of hits) {
    const chain = hit?.administrative;
    if (!hit || !chain?.ok || chain.regionId !== hit.region.id) {
      continue;
    }
    byRegion.set(hit.region.id, {
      regionType: chain.regionType,
      ancestors: chain.ancestors.map((item) => ({
        id: item.id,
        type: item.type,
      })),
      ancestorIds: [...chain.ancestorIds],
      stateAncestorId: chain.stateAncestorId,
    });
  }
  return Object.fromEntries(
    [...byRegion.entries()].sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  );
}
