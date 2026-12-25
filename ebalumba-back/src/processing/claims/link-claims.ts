import { LocationMentionRole, SignalKind } from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { ThreatMention } from '../dictionaries/threat-keywords';
import { splitTextSegments, type TextSegment } from './text-segments';
import {
  isInstructionSegment,
  mergeAdjacentLocationThreatBlocks,
} from './claim-blocks';
import type { LocationMentionOccurrence } from './location-mentions';
import { LocationMentionRoleSource } from './location-mention-roles';
import {
  attachBareEnds,
  dropContextualInfo,
  inSegment,
} from './link-claims.mentions';
import { pairSegment, type PairSegmentResult } from './link-claims.pairing';
import type { InfoWindow } from './info-window';

export interface LinkClaimsInput {
  text: string;
  threatMentions: ThreatMention[];
  locationMentions: LocationMentionOccurrence[];
  defaultLocation: ResolvedClaim['location'] | null;
  usedDefaultRegion: boolean;
  countryLocation?: ResolvedClaim['location'] | null;
  /** The message's stated window; every INFO claim carries it. */
  infoWindow?: InfoWindow | null;
}

export interface LinkClaimsResult {
  claims: ResolvedClaim[];
  needsLlm: boolean;
  reason: string;
}

const UNCERTAIN_ROLES: PairSegmentResult = {
  claims: [],
  needsLlm: true,
  reason: 'uncertain_location_roles',
};

function linkSegments(input: LinkClaimsInput): TextSegment[] {
  const isIndependentClause = (
    _slice: string,
    start: number,
    end: number,
  ): boolean => {
    const hasThreat = input.threatMentions.some(
      (mention) => mention.start >= start && mention.start < end,
    );
    const hasLocation = input.locationMentions.some(
      (mention) => mention.start >= start && mention.start < end,
    );
    return hasThreat && hasLocation;
  };
  return mergeAdjacentLocationThreatBlocks(
    splitTextSegments(input.text, isIndependentClause),
    input.text,
    input.threatMentions,
    input.locationMentions,
  );
}

function isPathContextMention(mention: LocationMentionOccurrence): boolean {
  return (
    mention.roleSource === LocationMentionRoleSource.PATH &&
    (mention.role === LocationMentionRole.VIA ||
      mention.role === LocationMentionRole.ORIGIN)
  );
}

/** Links one segment; null when the segment yields nothing to pair. */
function linkSegment(
  input: LinkClaimsInput,
  segment: TextSegment,
  mentionsWithRoles: LocationMentionOccurrence[],
): PairSegmentResult | null {
  const segmentMentions = inSegment(
    mentionsWithRoles,
    segment.start,
    segment.end,
  );
  if (
    segmentMentions.some(
      (mention) => mention.roleSource === LocationMentionRoleSource.UNSET,
    )
  ) {
    return UNCERTAIN_ROLES;
  }
  const suppressDefaultLocation = segmentMentions.some(isPathContextMention);
  const threats = attachBareEnds(
    inSegment(input.threatMentions, segment.start, segment.end),
  );
  const locations = segmentMentions.filter(
    (mention) => mention.role === LocationMentionRole.TARGET,
  );
  if (isInstructionSegment(segment.text)) {
    return null;
  }
  const prepared = dropContextualInfo(threats, locations.length);
  if (prepared.length === 0) {
    return null;
  }
  return pairSegment({
    segmentStart: segment.start,
    segmentText: segment.text,
    threats: prepared,
    locations,
    segmentMentions,
    defaultLocation: suppressDefaultLocation ? null : input.defaultLocation,
    countryLocation: suppressDefaultLocation ? null : input.countryLocation,
    usedDefaultRegion: suppressDefaultLocation
      ? false
      : input.usedDefaultRegion,
    suppressDefaultLocation,
  });
}

export function linkClaimsDeterministically(
  input: LinkClaimsInput,
): LinkClaimsResult {
  const segments = linkSegments(input);
  const claims: ResolvedClaim[] = [];
  let needsLlm = false;
  const reasons: string[] = [];

  // The mentions carry their roles from the alias step (`lookupAliases`).
  for (const segment of segments) {
    const linked = linkSegment(input, segment, input.locationMentions);
    if (!linked) {
      continue;
    }
    claims.push(...linked.claims);
    if (linked.needsLlm) {
      needsLlm = true;
      reasons.push(linked.reason);
    }
  }

  return {
    claims: claims.map((claim, index) => ({
      ...withInfoWindow(claim, input.infoWindow ?? null),
      index,
    })),
    needsLlm,
    reason: reasons[0] ?? (claims.length > 0 ? 'deterministic' : 'no_claims'),
  };
}

function withInfoWindow(
  claim: ResolvedClaim,
  window: InfoWindow | null,
): ResolvedClaim {
  if (claim.kind !== SignalKind.INFO || !window) {
    return claim;
  }
  return {
    ...claim,
    earliestMinutes: window.earliestMinutes,
    latestMinutes: window.latestMinutes,
  };
}
