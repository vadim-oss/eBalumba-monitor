import { AliasKind } from '../common/enums';
import { IndexedLocationPhrase } from '../geo/location-alias-index';

export type LocationResolutionMethod =
  | 'ALIAS'
  | 'REGION_NAME'
  | 'DEFAULT_REGION'
  | 'AMBIGUOUS'
  | 'NONE'
  | 'AMBIGUITY_AGENT'
  | 'CLAIM_LINKING';

export interface LocationResolutionSelection {
  aliasId: string | null;
  phrase: string;
  kind: string;
  regionId: string;
  regionCode: string | null;
}

export interface LocationResolutionCandidate extends LocationResolutionSelection {
  reason: string;
}

export interface LocationResolutionSnapshot {
  method: LocationResolutionMethod;
  selected: LocationResolutionSelection[];
  ambiguousCandidates: LocationResolutionCandidate[];
  defaultRegionId: string | null;
  thinkingSummary?: string | null;
  evidence?: string | null;
}

export function compactLocationHit(
  hit: IndexedLocationPhrase,
): LocationResolutionSelection {
  return {
    aliasId: hit.alias?.id ?? null,
    phrase: hit.alias?.phrase ?? hit.normalizedPhrase,
    kind:
      hit.origin === 'REGION_NAME'
        ? 'REGION_NAME'
        : (hit.alias?.kind ?? AliasKind.SETTLEMENT),
    regionId: hit.region.id,
    regionCode: hit.region.code,
  };
}

export function compactAmbiguousHit(
  hit: IndexedLocationPhrase,
  reason: string,
): LocationResolutionCandidate {
  return {
    ...compactLocationHit(hit),
    reason,
  };
}

export function resolveLocationMethod(input: {
  selected: IndexedLocationPhrase[];
  ambiguous: IndexedLocationPhrase[];
  usedDefaultRegion: boolean;
  agentSelected: boolean;
  /** Claim linking picked a tied candidate (the ambiguity agent did not run). */
  claimLinkingSelected?: boolean;
}): LocationResolutionMethod {
  if (input.agentSelected && input.selected.length > 0) {
    return 'AMBIGUITY_AGENT';
  }
  if (input.claimLinkingSelected && input.selected.length > 0) {
    return 'CLAIM_LINKING';
  }
  if (input.selected.some((hit) => hit.origin === 'ALIAS')) {
    return 'ALIAS';
  }
  if (input.selected.some((hit) => hit.origin === 'REGION_NAME')) {
    return 'REGION_NAME';
  }
  if (input.ambiguous.length > 0) {
    return 'AMBIGUOUS';
  }
  if (input.usedDefaultRegion) {
    return 'DEFAULT_REGION';
  }
  return 'NONE';
}

export function buildLocationResolution(input: {
  selected: IndexedLocationPhrase[];
  ambiguous: IndexedLocationPhrase[];
  usedDefaultRegion: boolean;
  agentSelected: boolean;
  claimLinkingSelected?: boolean;
  defaultRegionId: string | null;
  ambiguousReason?: string;
  thinkingSummary?: string | null;
  evidence?: string | null;
}): LocationResolutionSnapshot {
  const method = resolveLocationMethod(input);
  const reason =
    input.ambiguousReason ??
    (method === 'AMBIGUOUS'
      ? 'multiple_communities_no_disambiguation'
      : undefined);
  return {
    method,
    selected: input.selected.map(compactLocationHit),
    ambiguousCandidates: input.ambiguous.map((hit) =>
      compactAmbiguousHit(hit, reason ?? 'unresolved'),
    ),
    defaultRegionId: input.defaultRegionId,
    ...(input.thinkingSummary
      ? { thinkingSummary: input.thinkingSummary }
      : {}),
    ...(input.evidence ? { evidence: input.evidence } : {}),
  };
}
