import {
  LocationMentionRole,
  SignalKind,
  ThreatType,
} from '../../common/enums';
import { hasClaimLocation } from './location-from-hit';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

/** The claim names a hazard type other than UNKNOWN. */
export function hasKnownThreatType(claim: ResolvedClaim): boolean {
  return claim.threatType != null && claim.threatType !== ThreatType.UNKNOWN;
}

/** A THREAT claim without a known hazard type (INFO claims need none). */
export function lacksThreatType(claim: ResolvedClaim): boolean {
  return claim.kind === SignalKind.THREAT && !hasKnownThreatType(claim);
}

/**
 * A claim becomes a Signal when it is about a TARGET place, that place is
 * resolved, and a THREAT claim knows its hazard type.
 */
export function shouldPersistClaim(claim: ResolvedClaim): boolean {
  return (
    claim.locationMention?.role === LocationMentionRole.TARGET &&
    hasClaimLocation(claim.location) &&
    !lacksThreatType(claim)
  );
}
