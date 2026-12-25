import { RegionType } from '../common/enums';
import { ADMINISTRATIVE_LEVEL_RANK } from '../geo/administrative-chain';

/**
 * Hierarchical location placeholder grammar (fixed state-group scheme):
 *
 * - `STATE_<g>`                  a mentioned state;
 * - `<REGION_TYPE>_<g>_<k>`      a region under state group g, k-th of its
 *                                type in that group (DISTRICT, COMMUNITY,
 *                                SETTLEMENT);
 * - `COUNTRY_<k>`                a mentioned country;
 * - `UNGROUPED_<k>`              a resolved non-country region without a
 *                                STATE ancestor;
 * - `UNRESOLVED_<k>`             an ambiguous or unplaceable mention.
 *
 * Numbers follow first occurrence: groups are numbered per distinct state
 * ancestor (mentioned or not), ordinals per type within a group. The full
 * administrative chain lives only in metadata (`ancestorIds`), so a new level
 * never renames existing placeholders. No roles, blocks or text syntax.
 */

/** One administrative ancestor with its type (root first in a chain). */
export interface GeoAncestor {
  id: string;
  type: RegionType;
}

/**
 * Proven geo structure of a resolved region (from the snapshot or hit). The
 * typed ancestry makes every invariant checkable without the catalogue;
 * `ancestorIds` is exactly `ancestors.map(id)`.
 */
export interface PlaceholderGeo {
  regionType: RegionType;
  ancestors: readonly GeoAncestor[];
  ancestorIds: readonly string[];
  stateAncestorId: string | null;
}

/** Geo metadata stored on a hierarchical placeholder. */
export interface HierarchicalPlaceholderMeta {
  regionType: RegionType;
  stateGroup: number | null;
  typeOrdinal: number | null;
  stateAncestorId: string | null;
  ancestors: GeoAncestor[];
  ancestorIds: string[];
}

/** The part of a mapping entry the grammar reads. */
export interface HierarchicalMappingEntry {
  regionType?: RegionType | null;
  stateGroup?: number | null;
  stateAncestorId?: string | null;
}

export type ParsedPlaceholder =
  | { kind: 'STATE'; stateGroup: number }
  | {
      kind: 'IN_STATE';
      regionType: RegionType;
      stateGroup: number;
      typeOrdinal: number;
    }
  | { kind: 'COUNTRY'; typeOrdinal: number }
  | { kind: 'UNGROUPED'; typeOrdinal: number }
  | { kind: 'UNRESOLVED'; ordinal: number };

const IN_STATE_TYPES: readonly RegionType[] = [
  RegionType.DISTRICT,
  RegionType.COMMUNITY,
  RegionType.SETTLEMENT,
];

const POSITIVE = '([1-9][0-9]*)';
const STATE_PATTERN = new RegExp(`^STATE_${POSITIVE}$`);
const IN_STATE_PATTERN = new RegExp(
  `^(${IN_STATE_TYPES.join('|')})_${POSITIVE}_${POSITIVE}$`,
);
const SINGLE_PATTERN = new RegExp(
  `^(COUNTRY|UNGROUPED|UNRESOLVED)_${POSITIVE}$`,
);

/** Parses a hierarchical placeholder name; null for anything else. */
export function parseHierarchicalPlaceholder(
  key: string,
): ParsedPlaceholder | null {
  const state = STATE_PATTERN.exec(key);
  if (state) {
    return { kind: 'STATE', stateGroup: Number(state[1]) };
  }
  const inState = IN_STATE_PATTERN.exec(key);
  if (inState) {
    return {
      kind: 'IN_STATE',
      regionType: inState[1] as RegionType,
      stateGroup: Number(inState[2]),
      typeOrdinal: Number(inState[3]),
    };
  }
  const single = SINGLE_PATTERN.exec(key);
  if (single) {
    const ordinal = Number(single[2]);
    if (single[1] === 'COUNTRY') {
      return { kind: 'COUNTRY', typeOrdinal: ordinal };
    }
    if (single[1] === 'UNGROUPED') {
      return { kind: 'UNGROUPED', typeOrdinal: ordinal };
    }
    return { kind: 'UNRESOLVED', ordinal };
  }
  return null;
}

/** A hierarchical placeholder label (case and surrounding blanks ignored). */
export function isLocationPlaceholderLabel(value: string): boolean {
  return parseHierarchicalPlaceholder(value.trim().toUpperCase()) != null;
}

/**
 * The name and geo metadata of the next placeholder in `mapping` for one new
 * region. `geo: null` (unresolved, ambiguous or unplaceable) gives
 * `UNRESOLVED_<k>` without geo metadata. Pure: derives every counter from the
 * mapping, which the canonicalizer fills in occurrence order.
 */
export function nextHierarchicalPlaceholder(
  mapping: Readonly<Record<string, HierarchicalMappingEntry>>,
  geo: PlaceholderGeo | null,
): { key: string; meta: HierarchicalPlaceholderMeta | null } {
  const keys = Object.keys(mapping);
  const count = (prefix: string) =>
    keys.filter((key) => key.startsWith(prefix)).length + 1;
  if (!geo) {
    return { key: `UNRESOLVED_${count('UNRESOLVED_')}`, meta: null };
  }
  const base = {
    regionType: geo.regionType,
    ancestors: geo.ancestors.map((item) => ({ id: item.id, type: item.type })),
    ancestorIds: [...geo.ancestorIds],
  };
  if (geo.regionType === RegionType.COUNTRY) {
    const ordinal = count('COUNTRY_');
    return {
      key: `COUNTRY_${ordinal}`,
      meta: {
        ...base,
        stateGroup: null,
        typeOrdinal: ordinal,
        stateAncestorId: null,
      },
    };
  }
  if (geo.stateAncestorId == null) {
    const ordinal = count('UNGROUPED_');
    return {
      key: `UNGROUPED_${ordinal}`,
      meta: {
        ...base,
        stateGroup: null,
        typeOrdinal: ordinal,
        stateAncestorId: null,
      },
    };
  }
  const group = stateGroupOf(mapping, geo.stateAncestorId);
  if (geo.regionType === RegionType.STATE) {
    return {
      key: `STATE_${group}`,
      meta: {
        ...base,
        stateGroup: group,
        typeOrdinal: null,
        stateAncestorId: geo.stateAncestorId,
      },
    };
  }
  const ordinal =
    Object.values(mapping).filter(
      (entry) =>
        entry.regionType === geo.regionType && entry.stateGroup === group,
    ).length + 1;
  return {
    key: `${geo.regionType}_${group}_${ordinal}`,
    meta: {
      ...base,
      stateGroup: group,
      typeOrdinal: ordinal,
      stateAncestorId: geo.stateAncestorId,
    },
  };
}

/** Existing group of a state ancestor, or the next free group number. */
function stateGroupOf(
  mapping: Readonly<Record<string, HierarchicalMappingEntry>>,
  stateAncestorId: string,
): number {
  let max = 0;
  for (const entry of Object.values(mapping)) {
    if (entry.stateGroup == null) {
      continue;
    }
    if (entry.stateAncestorId === stateAncestorId) {
      return entry.stateGroup;
    }
    max = Math.max(max, entry.stateGroup);
  }
  return max + 1;
}

const REGION_TYPES = new Set<string>(Object.values(RegionType));

function isRegionType(value: unknown): value is RegionType {
  return typeof value === 'string' && REGION_TYPES.has(value);
}

/**
 * The first way typed ancestry contradicts itself, or null. Pure; shared by
 * the snapshot reader (fail-closed) and the integrity validator:
 *
 * - `ancestorIds` is exactly `ancestors.map(id)`, ids unique and not the region;
 * - at most one STATE, the region included (checked first, as in
 *   administrativeChain);
 * - ancestors… → region strictly descend COUNTRY > STATE > DISTRICT >
 *   COMMUNITY > SETTLEMENT (skipping levels is fine);
 * - `stateAncestorId` is exactly that STATE (the region itself for a STATE),
 *   null when there is none.
 */
export function geoAncestryViolation(input: {
  regionId: string | null;
  regionType: unknown;
  ancestors: unknown;
  ancestorIds: unknown;
  stateAncestorId: unknown;
}):
  | 'ancestors'
  | 'ancestorIds'
  | 'typeOrder'
  | 'multipleStates'
  | 'stateAncestorId'
  | null {
  const { regionType, ancestors } = input;
  if (!isRegionType(regionType) || !isGeoAncestorList(ancestors)) {
    return 'ancestors';
  }
  const ids = ancestors.map((item) => item.id);
  if (!ancestorIdsMatch(ids, input.ancestorIds, input.regionId)) {
    return 'ancestorIds';
  }
  // Same priority as administrativeChain: MULTIPLE_STATES before type order.
  const states = ancestors.filter((item) => item.type === RegionType.STATE);
  const selfState = regionType === RegionType.STATE;
  if (states.length + (selfState ? 1 : 0) > 1) {
    return 'multipleStates';
  }
  if (
    !strictlyDescending([...ancestors.map((item) => item.type), regionType])
  ) {
    return 'typeOrder';
  }
  const expectedState = selfState ? input.regionId : (states[0]?.id ?? null);
  if ((input.stateAncestorId ?? null) !== expectedState) {
    return 'stateAncestorId';
  }
  return null;
}

function isGeoAncestorList(value: unknown): value is GeoAncestor[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item != null &&
        typeof item === 'object' &&
        typeof (item as GeoAncestor).id === 'string' &&
        isRegionType((item as GeoAncestor).type),
    )
  );
}

/** `ancestorIds` mirrors the ancestor ids exactly, without repeats or the region itself. */
function ancestorIdsMatch(
  ids: string[],
  ancestorIds: unknown,
  regionId: string | null,
): boolean {
  return (
    Array.isArray(ancestorIds) &&
    ancestorIds.length === ids.length &&
    ids.every((id, index) => ancestorIds[index] === id) &&
    new Set(ids).size === ids.length &&
    (regionId == null || !ids.includes(regionId))
  );
}

function strictlyDescending(chain: RegionType[]): boolean {
  for (let index = 1; index < chain.length; index += 1) {
    const parent = chain[index - 1];
    const child = chain[index];
    if (
      !(ADMINISTRATIVE_LEVEL_RANK[parent] < ADMINISTRATIVE_LEVEL_RANK[child])
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Validated geo of an unknown record (persisted snapshot), or null when it is
 * missing or its typed ancestry is inconsistent: never repaired, never guessed.
 */
export function placeholderGeoFromRecord(
  value: unknown,
  regionId: string,
): PlaceholderGeo | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    geoAncestryViolation({
      regionId,
      regionType: record.regionType,
      ancestors: record.ancestors,
      ancestorIds: record.ancestorIds,
      stateAncestorId: record.stateAncestorId,
    }) != null
  ) {
    return null;
  }
  const ancestors = (record.ancestors as GeoAncestor[]).map((item) => ({
    id: item.id,
    type: item.type,
  }));
  return {
    regionType: record.regionType as RegionType,
    ancestors,
    ancestorIds: ancestors.map((item) => item.id),
    stateAncestorId: (record.stateAncestorId as string | null) ?? null,
  };
}
