import { In, type Repository } from 'typeorm';
import { RegionType } from '../../common/enums';
import type { Region } from '../../geo/entities/region.entity';

/** A region as the agent sees it: identity plus its district and state names. */
export interface RegionSummary {
  regionId: string;
  code: string | null;
  name: string;
  type: RegionType;
  districtName: string | null;
  stateName: string | null;
}

/** Country > state > district > community: four parent hops at most. */
const MAX_PARENT_HOPS = 4;

/**
 * Loads the regions with the given ids and their ancestors along
 * `parent_id`, one query per level, up to the country. Unknown ids load
 * nothing.
 */
export async function loadRegionsWithAncestors(
  regions: Pick<Repository<Region>, 'find'>,
  ids: readonly string[],
): Promise<Map<string, Region>> {
  const loaded = new Map<string, Region>();
  let pending = [...new Set(ids)];
  for (let hop = 0; hop <= MAX_PARENT_HOPS && pending.length > 0; hop += 1) {
    const rows = await regions.find({ where: { id: In(pending) } });
    for (const row of rows) {
      loaded.set(row.id, row);
    }
    pending = [
      ...new Set(
        rows.flatMap((row) =>
          row.parentId && !loaded.has(row.parentId) ? [row.parentId] : [],
        ),
      ),
    ];
  }
  return loaded;
}

/**
 * Loads the regions and their ancestors and returns a summary per requested
 * id. Unknown ids are left out.
 */
export async function summarizeRegions(
  regions: Pick<Repository<Region>, 'find'>,
  ids: readonly string[],
): Promise<Map<string, RegionSummary>> {
  const loaded = await loadRegionsWithAncestors(regions, ids);
  const summaries = new Map<string, RegionSummary>();
  for (const id of ids) {
    const region = loaded.get(id);
    if (region) {
      summaries.set(id, summarize(region, loaded));
    }
  }
  return summaries;
}

/** The region followed by its ancestors, nearest first. */
export function ancestry(
  region: Region,
  loaded: ReadonlyMap<string, Region>,
): Region[] {
  const chain = [region];
  const seen = new Set([region.id]);
  let parentId = region.parentId;
  while (parentId && !seen.has(parentId)) {
    const parent = loaded.get(parentId);
    if (!parent) {
      break;
    }
    chain.push(parent);
    seen.add(parent.id);
    parentId = parent.parentId;
  }
  return chain;
}

function summarize(
  region: Region,
  loaded: ReadonlyMap<string, Region>,
): RegionSummary {
  const chain = ancestry(region, loaded);
  const nameOf = (type: RegionType) =>
    chain.find((item) => item.type === type)?.name ?? null;
  return {
    regionId: region.id,
    code: region.code,
    name: region.name,
    type: region.type,
    districtName: nameOf(RegionType.DISTRICT) ?? region.districtName,
    stateName: nameOf(RegionType.STATE),
  };
}
