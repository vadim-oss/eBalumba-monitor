import { RegionType } from '../common/enums';

/** What an administrative chain needs of a region; `Region` satisfies it. */
export interface AdministrativeRegionLink {
  id: string;
  type: RegionType;
  parentId: string | null;
}

export type AdministrativeChainFailure =
  | 'REGION_NOT_FOUND'
  | 'PARENT_NOT_FOUND'
  | 'CYCLE'
  | 'MULTIPLE_STATES'
  | 'INVALID_TYPE_ORDER';

export interface AdministrativeAncestor {
  id: string;
  type: RegionType;
}

export type AdministrativeChain =
  | {
      ok: true;
      regionId: string;
      regionType: RegionType;
      /** Administrative ancestors, root first; the region itself excluded. */
      ancestors: readonly AdministrativeAncestor[];
      ancestorIds: readonly string[];
      /** The region itself when STATE, else the only STATE ancestor, else null. */
      stateAncestorId: string | null;
    }
  | { ok: false; regionId: string; reason: AdministrativeChainFailure };

/** Higher administrative levels have lower ranks. */
export const ADMINISTRATIVE_LEVEL_RANK: Readonly<Record<RegionType, number>> = {
  [RegionType.COUNTRY]: 0,
  [RegionType.STATE]: 1,
  [RegionType.DISTRICT]: 2,
  [RegionType.COMMUNITY]: 3,
  [RegionType.SETTLEMENT]: 4,
};

/**
 * The proven administrative chain of a region along `regions.parent_id`
 * (`threatCoverageParentId` is a delivery relation and never read). Pure and
 * fail-closed; the reason is deterministic:
 *
 * 1. walking up from the region: the region missing → REGION_NOT_FOUND; at
 *    each step a parent already walked (self-cycle included) → CYCLE, then a
 *    parent missing from the catalogue → PARENT_NOT_FOUND;
 * 2. on the complete chain only: more than one STATE (the region included)
 *    → MULTIPLE_STATES, then a parent not strictly above its child in
 *    COUNTRY > STATE > DISTRICT > COMMUNITY > SETTLEMENT → INVALID_TYPE_ORDER.
 *    Skipping levels (SETTLEMENT → STATE) is allowed.
 *
 * A chain without any STATE (a country, or a region right under a country) is
 * valid with `stateAncestorId: null`.
 */
export function administrativeChain(
  regionId: string,
  catalogue: ReadonlyMap<string, AdministrativeRegionLink>,
): AdministrativeChain {
  const region = catalogue.get(regionId);
  if (!region) {
    return { ok: false, regionId, reason: 'REGION_NOT_FOUND' };
  }
  const upward: AdministrativeRegionLink[] = [region];
  const walked = new Set<string>([region.id]);
  let parentId = region.parentId;
  while (parentId != null) {
    if (walked.has(parentId)) {
      return { ok: false, regionId, reason: 'CYCLE' };
    }
    const parent = catalogue.get(parentId);
    if (!parent) {
      return { ok: false, regionId, reason: 'PARENT_NOT_FOUND' };
    }
    walked.add(parent.id);
    upward.push(parent);
    parentId = parent.parentId;
  }
  const states = upward.filter((item) => item.type === RegionType.STATE);
  if (states.length > 1) {
    return { ok: false, regionId, reason: 'MULTIPLE_STATES' };
  }
  for (let index = 1; index < upward.length; index += 1) {
    const child = upward[index - 1];
    const parent = upward[index];
    if (
      !child ||
      !parent ||
      !(
        ADMINISTRATIVE_LEVEL_RANK[parent.type] <
        ADMINISTRATIVE_LEVEL_RANK[child.type]
      )
    ) {
      return { ok: false, regionId, reason: 'INVALID_TYPE_ORDER' };
    }
  }
  const ancestors = upward
    .slice(1)
    .reverse()
    .map((item) => Object.freeze({ id: item.id, type: item.type }));
  return {
    ok: true,
    regionId,
    regionType: region.type,
    ancestors: Object.freeze(ancestors),
    ancestorIds: Object.freeze(ancestors.map((item) => item.id)),
    stateAncestorId: states[0]?.id ?? null,
  };
}
