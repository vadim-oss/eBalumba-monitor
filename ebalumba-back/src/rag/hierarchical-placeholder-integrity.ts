import { RegionType } from '../common/enums';
import type {
  LocationPlaceholderMapping,
  LocationPlaceholderMeta,
} from './claim-skeleton';
import {
  geoAncestryViolation,
  parseHierarchicalPlaceholder,
  type ParsedPlaceholder,
} from './hierarchical-placeholders';

export type HierarchicalPlaceholderFatal =
  | 'PLACEHOLDER_NAME_INVALID'
  | 'PLACEHOLDER_GEO_MISMATCH'
  | 'PLACEHOLDER_ANCESTRY_INVALID'
  | 'STATE_GROUP_CONFLICT'
  | 'PLACEHOLDER_ORDINAL_DUPLICATE';

export interface HierarchicalPlaceholderFinding {
  code: HierarchicalPlaceholderFatal;
  placeholder: string;
  field?: string;
}

/**
 * Structural checks of the hierarchical placeholder grammar on a stored
 * mapping. Pure; reports every violation, never throws.
 *
 * - the name parses (`STATE_<g>`, `<TYPE>_<g>_<k>`, `COUNTRY_<k>`,
 *   `UNGROUPED_<k>`, `UNRESOLVED_<k>`);
 * - the metadata matches the name: type, group, ordinal, and whether it has
 *   a state (PLACEHOLDER_GEO_MISMATCH); UNRESOLVED → unresolved;
 * - the typed ancestry is consistent without any catalogue
 *   (PLACEHOLDER_ANCESTRY_INVALID): ancestorIds = ancestors ids, strict type
 *   order, one STATE at most and it is stateAncestorId; UNGROUPED has no
 *   hidden STATE;
 * - one state ancestor per group and one group per state ancestor;
 * - no two placeholders with the same (regionType, stateGroup, typeOrdinal).
 */
export function checkHierarchicalPlaceholders(
  mapping: LocationPlaceholderMapping,
): HierarchicalPlaceholderFinding[] {
  const findings: HierarchicalPlaceholderFinding[] = [];
  const groups = new StateGroupRegistry();
  const seenOrdinals = new Set<string>();
  for (const [placeholder, meta] of Object.entries(mapping)) {
    const shape = placeholderShape(placeholder, meta);
    if (shape !== 'RESOLVED') {
      if (shape !== 'UNRESOLVED') {
        findings.push(shape);
      }
      continue;
    }
    const group = meta.stateGroup ?? null;
    const state = meta.stateAncestorId ?? null;
    if (group != null && state != null && !groups.register(state, group)) {
      findings.push({ code: 'STATE_GROUP_CONFLICT', placeholder });
    }
    const ordinalKey = `${meta.regionType}|${group ?? ''}|${meta.typeOrdinal ?? ''}`;
    if (seenOrdinals.has(ordinalKey)) {
      findings.push({ code: 'PLACEHOLDER_ORDINAL_DUPLICATE', placeholder });
    } else {
      seenOrdinals.add(ordinalKey);
    }
  }
  return findings;
}

/**
 * Per-placeholder checks: a finding, UNRESOLVED for a valid UNRESOLVED
 * placeholder (nothing more to check), or RESOLVED for a valid resolved
 * placeholder that takes part in the cross-placeholder checks.
 */
function placeholderShape(
  placeholder: string,
  meta: LocationPlaceholderMeta,
): HierarchicalPlaceholderFinding | 'UNRESOLVED' | 'RESOLVED' {
  const parsed = parseHierarchicalPlaceholder(placeholder);
  if (!parsed) {
    return { code: 'PLACEHOLDER_NAME_INVALID', placeholder };
  }
  const mismatch = metadataMismatch(parsed, meta);
  if (mismatch) {
    return { code: 'PLACEHOLDER_GEO_MISMATCH', placeholder, field: mismatch };
  }
  if (parsed.kind === 'UNRESOLVED') {
    return 'UNRESOLVED';
  }
  const ancestry = ancestryViolation(parsed.kind, meta);
  if (ancestry) {
    return {
      code: 'PLACEHOLDER_ANCESTRY_INVALID',
      placeholder,
      field: ancestry,
    };
  }
  return 'RESOLVED';
}

/** One state ancestor per group and one group per state ancestor. */
class StateGroupRegistry {
  private readonly groupByState = new Map<string, number>();
  private readonly stateByGroup = new Map<number, string>();

  /** Records the pair; false when it conflicts with an earlier pair. */
  register(state: string, group: number): boolean {
    const knownGroup = this.groupByState.get(state);
    const knownState = this.stateByGroup.get(group);
    const consistent =
      (knownGroup == null || knownGroup === group) &&
      (knownState == null || knownState === state);
    this.groupByState.set(state, knownGroup ?? group);
    this.stateByGroup.set(group, knownState ?? state);
    return consistent;
  }
}

type ResolvedPlaceholder = Exclude<ParsedPlaceholder, { kind: 'UNRESOLVED' }>;

/** What the name of a resolved placeholder says about its metadata. */
interface NameExpectation {
  regionTypeMatches: (regionType: RegionType | null | undefined) => boolean;
  hasState: boolean;
  stateGroup: number | null;
  typeOrdinal: number | null;
}

function nameExpectation(parsed: ResolvedPlaceholder): NameExpectation {
  switch (parsed.kind) {
    case 'STATE':
      return {
        regionTypeMatches: (type) => type === RegionType.STATE,
        hasState: true,
        stateGroup: parsed.stateGroup,
        typeOrdinal: null,
      };
    case 'IN_STATE':
      return {
        regionTypeMatches: (type) => type === parsed.regionType,
        hasState: true,
        stateGroup: parsed.stateGroup,
        typeOrdinal: parsed.typeOrdinal,
      };
    case 'COUNTRY':
      return {
        regionTypeMatches: (type) => type === RegionType.COUNTRY,
        hasState: false,
        stateGroup: null,
        typeOrdinal: parsed.typeOrdinal,
      };
    case 'UNGROUPED':
      return {
        regionTypeMatches: (type) =>
          type != null &&
          type !== RegionType.COUNTRY &&
          type !== RegionType.STATE,
        hasState: false,
        stateGroup: null,
        typeOrdinal: parsed.typeOrdinal,
      };
  }
}

/** The first metadata field that contradicts the name, or null. */
function metadataMismatch(
  parsed: ParsedPlaceholder,
  meta: LocationPlaceholderMeta,
): string | null {
  if (parsed.kind === 'UNRESOLVED') {
    return meta.unresolved === true ? null : 'unresolved';
  }
  if (meta.unresolved === true) {
    return 'unresolved';
  }
  if (typeof meta.regionId !== 'string' || meta.regionId === '') {
    return 'regionId';
  }
  const expected = nameExpectation(parsed);
  if (!expected.regionTypeMatches(meta.regionType)) {
    return 'regionType';
  }
  if ((meta.stateAncestorId != null) !== expected.hasState) {
    return 'stateAncestorId';
  }
  if ((meta.stateGroup ?? null) !== expected.stateGroup) {
    return 'stateGroup';
  }
  if ((meta.typeOrdinal ?? null) !== expected.typeOrdinal) {
    return 'typeOrdinal';
  }
  return null;
}

/**
 * Typed-ancestry violation of a resolved placeholder, or null: the shared
 * catalogue-free check, plus no hidden STATE above an UNGROUPED region and no
 * ancestor above a COUNTRY.
 */
function ancestryViolation(
  kind: 'STATE' | 'IN_STATE' | 'COUNTRY' | 'UNGROUPED',
  meta: LocationPlaceholderMeta,
): string | null {
  const ancestors = Array.isArray(meta.ancestors) ? meta.ancestors : null;
  if (
    kind === 'UNGROUPED' &&
    ancestors?.some((item) => item?.type === RegionType.STATE)
  ) {
    return 'hiddenState';
  }
  if (kind === 'COUNTRY' && ancestors != null && ancestors.length > 0) {
    return 'ancestors';
  }
  return geoAncestryViolation({
    regionId: meta.regionId,
    regionType: meta.regionType,
    ancestors: meta.ancestors,
    ancestorIds: meta.ancestorIds,
    stateAncestorId: meta.stateAncestorId,
  });
}
