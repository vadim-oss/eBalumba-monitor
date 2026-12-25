import { RegionType } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';
import { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { LOCATION_CONFIDENCE } from './claim-confidence';

export const EMPTY_CLAIM_LOCATION: ResolvedClaim['location'] = {
  countryId: null,
  stateId: null,
  communityId: null,
  settlementId: null,
};

export function locationFromHit(
  hit: IndexedLocationPhrase,
): ResolvedClaim['location'] {
  return locationFromRegion(hit.region, {
    countryId: countryIdFromHit(hit),
    stateId: hit.state?.id ?? null,
    communityId: hit.community?.id ?? null,
  });
}

export function locationFromRegion(
  region: Region,
  parents: {
    countryId?: string | null;
    stateId: string | null;
    communityId: string | null;
  } = {
    stateId: null,
    communityId: null,
  },
): ResolvedClaim['location'] {
  if (region.type === RegionType.COUNTRY) {
    return {
      countryId: region.id,
      stateId: null,
      communityId: null,
      settlementId: null,
    };
  }
  if (region.type === RegionType.STATE) {
    return {
      countryId: parents.countryId ?? region.parentId,
      stateId: region.id,
      communityId: null,
      settlementId: null,
    };
  }
  if (region.type === RegionType.DISTRICT) {
    // Claims carry no district level: a district stands for its state.
    return {
      countryId: parents.countryId ?? null,
      stateId: parents.stateId ?? region.parentId,
      communityId: null,
      settlementId: null,
    };
  }
  if (region.type === RegionType.COMMUNITY) {
    return {
      countryId: parents.countryId ?? null,
      stateId: parents.stateId ?? region.parentId,
      communityId: region.id,
      settlementId: null,
    };
  }
  if (region.type === RegionType.SETTLEMENT) {
    return {
      countryId: parents.countryId ?? null,
      stateId: parents.stateId,
      communityId: parents.communityId ?? region.parentId,
      settlementId: region.id,
    };
  }
  return { ...EMPTY_CLAIM_LOCATION };
}

export function hasClaimLocation(location: ResolvedClaim['location']): boolean {
  return Boolean(
    location.countryId ||
    location.stateId ||
    location.communityId ||
    location.settlementId,
  );
}

export function locationConfidenceOf(
  location: ResolvedClaim['location'],
  unresolved: boolean,
  usedDefaultRegion: boolean,
): number {
  if (unresolved || !hasClaimLocation(location)) {
    return LOCATION_CONFIDENCE.UNRESOLVED;
  }
  if (usedDefaultRegion) {
    return location.communityId
      ? LOCATION_CONFIDENCE.DEFAULT_COMMUNITY
      : LOCATION_CONFIDENCE.DEFAULT_STATE;
  }
  if (location.communityId || location.settlementId) {
    return LOCATION_CONFIDENCE.NAMED_COMMUNITY;
  }
  if (location.stateId) {
    return LOCATION_CONFIDENCE.STATE;
  }
  if (location.countryId) {
    return LOCATION_CONFIDENCE.COUNTRY;
  }
  return LOCATION_CONFIDENCE.UNRESOLVED;
}

/**
 * Location confidence of a place the ambiguity agent chose: below a place
 * the text names unambiguously, the same as a named state otherwise.
 */
export function agentSelectedLocationConfidence(
  location: ResolvedClaim['location'],
): number {
  return location.communityId
    ? LOCATION_CONFIDENCE.AGENT_COMMUNITY
    : LOCATION_CONFIDENCE.STATE;
}

function countryIdFromHit(hit: IndexedLocationPhrase): string | null {
  if (hit.region.type === RegionType.COUNTRY) {
    return hit.region.id;
  }
  if (hit.country?.id) {
    return hit.country.id;
  }
  if (hit.region.type === RegionType.STATE) {
    return hit.region.parentId;
  }
  return hit.state?.parentId ?? null;
}
