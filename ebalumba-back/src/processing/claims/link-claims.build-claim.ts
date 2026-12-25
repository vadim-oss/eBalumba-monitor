import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatType,
} from '../../common/enums';
import { extractMovementDirection } from './movement-direction';
import { THREAT_CONFIDENCE } from './claim-confidence';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { ThreatMention } from '../dictionaries/threat-keywords';
import type { LocationMentionOccurrence } from './location-mentions';
import {
  EMPTY_CLAIM_LOCATION,
  hasClaimLocation,
  locationConfidenceOf,
  locationFromHit,
} from './location-from-hit';

/** Segment-wide context shared by every claim built from one segment. */
export interface ClaimSegmentContext {
  segmentText: string;
  segmentStart: number;
  segmentMentions: LocationMentionOccurrence[];
  directionTargetMentions: LocationMentionOccurrence[];
  segmentThreats: ThreatMention[];
  allowSharedDirectionAcrossTargets: boolean;
  evidence: string;
}

export interface BuildClaimInput extends ClaimSegmentContext {
  threat: ThreatMention;
  locationMention: LocationMentionOccurrence | null;
  explicitLocation?: ResolvedClaim['location'] | null;
  usedDefaultRegion: boolean;
  relationConfidence: number;
  reasoning: string;
}

function claimLocationOf(input: BuildClaimInput): {
  location: ResolvedClaim['location'];
  unresolved: boolean;
} {
  const hit = input.locationMention?.resolvedHit;
  if (hit) {
    return { location: locationFromHit(hit), unresolved: false };
  }
  return {
    location: { ...EMPTY_CLAIM_LOCATION, ...(input.explicitLocation ?? {}) },
    unresolved: !input.explicitLocation,
  };
}

function claimThreatTypeOf(threat: ThreatMention): ThreatType | null {
  return (
    threat.threatType ??
    (threat.kind === SignalKind.INFO ? null : ThreatType.UNKNOWN)
  );
}

function claimMentionOf(
  mention: LocationMentionOccurrence | null,
): ResolvedClaim['locationMention'] {
  return {
    text: mention?.text ?? null,
    start: mention?.start ?? null,
    end: mention?.end ?? null,
    role: LocationMentionRole.TARGET,
  };
}

function movementDirectionOf(
  input: BuildClaimInput,
): ResolvedClaim['movementDirection'] {
  return extractMovementDirection({
    segmentText: input.segmentText,
    segmentStart: input.segmentStart,
    targetMention: input.locationMention,
    segmentMentions: input.segmentMentions,
    directionTargetMentions: input.directionTargetMentions,
    segmentThreats: input.segmentThreats,
    allowSharedDirectionAcrossTargets: input.allowSharedDirectionAcrossTargets,
  }).direction;
}

export function buildClaim(input: BuildClaimInput): ResolvedClaim {
  const { location, unresolved } = claimLocationOf(input);
  const kind = input.threat.kind;
  const threatType = claimThreatTypeOf(input.threat);
  const infoHorizon =
    kind === SignalKind.INFO ? (input.threat.infoHorizon ?? null) : null;
  return {
    index: 0,
    kind,
    action: input.threat.action,
    threatType,
    locationMention: claimMentionOf(input.locationMention),
    location,
    evidenceText: input.evidence,
    locationConfidence: locationConfidenceOf(
      location,
      unresolved || !hasClaimLocation(location),
      input.usedDefaultRegion,
    ),
    threatConfidence:
      threatType && threatType !== ThreatType.UNKNOWN
        ? THREAT_CONFIDENCE.RULE_KNOWN_TYPE
        : THREAT_CONFIDENCE.UNKNOWN_TYPE,
    relationConfidence: input.relationConfidence,
    totalConfidence: 0,
    reasoningSummary: input.reasoning,
    movementDirection: movementDirectionOf(input),
    locationSource: input.usedDefaultRegion
      ? ClaimLocationSource.DEFAULT
      : ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    infoHorizon,
    earliestMinutes: null,
    latestMinutes: null,
    mentionedModels: input.threat.mentionedModels ?? [],
  };
}
