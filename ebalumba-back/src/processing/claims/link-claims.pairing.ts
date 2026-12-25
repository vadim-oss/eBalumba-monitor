import { SignalKind } from '../../common/enums';
import { canShareDirectionAcrossTargets } from './movement-direction';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { ThreatMention } from '../dictionaries/threat-keywords';
import type { LocationMentionOccurrence } from './location-mentions';
import { hasClaimLocation } from './location-from-hit';
import {
  buildClaim,
  type ClaimSegmentContext,
} from './link-claims.build-claim';
import {
  clipEvidence,
  hasCountryScopeHint,
  isInterleavedPairs,
  preferSpecificLocations,
} from './link-claims.mentions';
import { RELATION_CONFIDENCE } from './claim-confidence';

type ClaimLocation = ResolvedClaim['location'];

export interface PairSegmentInput {
  segmentStart: number;
  segmentText: string;
  threats: ThreatMention[];
  locations: LocationMentionOccurrence[];
  segmentMentions: LocationMentionOccurrence[];
  defaultLocation: ClaimLocation | null;
  countryLocation?: ClaimLocation | null;
  usedDefaultRegion: boolean;
  suppressDefaultLocation: boolean;
}

export interface PairSegmentResult {
  claims: ResolvedClaim[];
  needsLlm: boolean;
  reason: string;
}

interface ClaimPairing {
  explicitLocation?: ClaimLocation | null;
  usedDefaultRegion: boolean;
  relationConfidence: number;
  reasoning: string;
}

type ClaimFactory = (
  threat: ThreatMention,
  locationMention: LocationMentionOccurrence | null,
  pairing: ClaimPairing,
) => ResolvedClaim;

function pairingWithMention(
  relationConfidence: number,
  reasoning: string,
): ClaimPairing {
  return { usedDefaultRegion: false, relationConfidence, reasoning };
}

function settled(
  claims: ResolvedClaim[],
  reason: string,
  needsLlm = false,
): PairSegmentResult {
  return { claims, needsLlm, reason };
}

/** Pairs threats with explicit target mentions; null when the shape is not one of the known patterns. */
function pairWithMentions(
  threats: ThreatMention[],
  locations: LocationMentionOccurrence[],
  make: ClaimFactory,
): PairSegmentResult | null {
  if (threats.length === 1 && locations.length >= 1) {
    const reason = 'one_threat_many_locations';
    const pairing = pairingWithMention(
      RELATION_CONFIDENCE.EXPLICIT_PAIR,
      reason,
    );
    return settled(
      locations.map((location) => make(threats[0], location, pairing)),
      reason,
    );
  }
  if (threats.length >= 1 && locations.length === 1) {
    const reason = 'many_threats_one_location';
    const pairing = pairingWithMention(
      RELATION_CONFIDENCE.EXPLICIT_PAIR,
      reason,
    );
    return settled(
      threats.map((threat) => make(threat, locations[0], pairing)),
      reason,
    );
  }
  if (threats.length > 1 && locations.length > 1) {
    if (
      threats.length === locations.length &&
      isInterleavedPairs(threats, locations)
    ) {
      const reason = 'interleaved_pairs';
      const pairing = pairingWithMention(
        RELATION_CONFIDENCE.INTERLEAVED_PAIR,
        reason,
      );
      return settled(
        threats.map((threat, index) => make(threat, locations[index], pairing)),
        reason,
      );
    }
    return settled([], 'ambiguous_many_to_many', true);
  }
  return null;
}

function defaultRegionPairing(
  fallbackLocation: ClaimLocation | null,
  usedDefaultRegion: boolean,
): ClaimPairing {
  return {
    explicitLocation: fallbackLocation,
    usedDefaultRegion,
    relationConfidence: RELATION_CONFIDENCE.DEFAULT_REGION,
    reasoning: 'default_region',
  };
}

/** Assigns country-scoped threats to the country; null when no threat carries a country scope hint. */
function pairCountryScope(
  threats: ThreatMention[],
  countryLocation: ClaimLocation,
  input: PairSegmentInput,
  make: ClaimFactory,
): PairSegmentResult | null {
  const countryEligible = threats.filter(hasCountryScopeHint);
  if (countryEligible.length === 0) {
    return null;
  }
  const remaining = threats.filter((threat) => !hasCountryScopeHint(threat));
  const countryClaims = countryEligible.map((threat) =>
    make(threat, null, {
      explicitLocation: countryLocation,
      usedDefaultRegion: false,
      relationConfidence: RELATION_CONFIDENCE.COUNTRY_SCOPE,
      reasoning: 'country_scope',
    }),
  );
  if (remaining.length === 0) {
    return settled(countryClaims, 'country_scope');
  }
  const fallbackLocation = input.defaultLocation;
  if (!fallbackLocation) {
    return settled(countryClaims, 'threat_without_location', true);
  }
  const pairing = defaultRegionPairing(
    fallbackLocation,
    input.usedDefaultRegion,
  );
  return settled(
    [
      ...countryClaims,
      ...remaining.map((threat) => make(threat, null, pairing)),
    ],
    'country_and_default',
  );
}

function usableCountryLocation(
  countryLocation: ClaimLocation | null | undefined,
): ClaimLocation | null {
  return countryLocation && hasClaimLocation(countryLocation)
    ? countryLocation
    : null;
}

function pairWithoutMentions(
  threats: ThreatMention[],
  locationCount: number,
  input: PairSegmentInput,
  make: ClaimFactory,
): PairSegmentResult {
  const fallbackLocation = input.defaultLocation;
  if (locationCount === 0) {
    if (input.suppressDefaultLocation) {
      return settled([], 'path_without_target');
    }
    const countryLocation = usableCountryLocation(input.countryLocation);
    const countryResult = countryLocation
      ? pairCountryScope(threats, countryLocation, input, make)
      : null;
    if (countryResult) {
      return countryResult;
    }
    if (!fallbackLocation) {
      return settled([], 'threat_without_location', true);
    }
  }
  const pairing = defaultRegionPairing(
    fallbackLocation,
    input.usedDefaultRegion,
  );
  return settled(
    threats.map((threat) => make(threat, null, pairing)),
    'default_region',
  );
}

/** Pairs the threat mentions of one segment with its target location mentions. */
export function pairSegment(input: PairSegmentInput): PairSegmentResult {
  const threats = [...input.threats].sort(
    (left, right) => left.start - right.start,
  );
  const locations = preferSpecificLocations(
    [...input.locations].sort((left, right) => left.start - right.start),
  );
  const context: ClaimSegmentContext = {
    segmentText: input.segmentText,
    segmentStart: input.segmentStart,
    segmentMentions: input.segmentMentions,
    segmentThreats: threats,
    directionTargetMentions: locations,
    allowSharedDirectionAcrossTargets: canShareDirectionAcrossTargets(
      threats.filter((item) => item.kind !== SignalKind.INFO).length,
      locations.length,
    ),
    evidence: clipEvidence(input.segmentText),
  };
  const make: ClaimFactory = (threat, locationMention, pairing) =>
    buildClaim({ ...context, threat, locationMention, ...pairing });
  return (
    pairWithMentions(threats, locations, make) ??
    pairWithoutMentions(threats, locations.length, input, make)
  );
}
