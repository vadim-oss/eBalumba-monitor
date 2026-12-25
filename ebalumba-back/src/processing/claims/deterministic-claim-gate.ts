import {
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import {
  ResolvedClaimSchema,
  type ResolvedClaim,
} from '../../ai/schemas/resolved-claim.schema';
import { THREAT_TYPE_PARENT } from '../dictionaries/threat-keywords';
import type { LocationMentionOccurrence } from './location-mentions';
import { hasClaimLocation } from './location-from-hit';
import { hasKnownThreatType, shouldPersistClaim } from './should-persist-claim';

/** `claimsLinkReason` and finalization reason of a run finalized by the gate. */
export const DETERMINISTIC_CLAIMS_REASON = 'deterministic_claims';

/**
 * `claimsLinkReason` of a message whose deterministic claims wait for the
 * ambiguity agent: a top-tier tie was the gate's only rejection reason.
 */
export const AMBIGUITY_AGENT_CLAIMS_REASON = 'ambiguous_location_claims';

/**
 * Why free text was not finalized from its deterministic claim hints. The
 * message then continues to Local RAG and the LLM unchanged.
 */
export enum DeterministicClaimRejection {
  /** PROCESSING_DETERMINISTIC_FINALIZE_ENABLED=false. */
  DISABLED = 'DISABLED',
  /** A trusted contract matched but did not validate; the text is not trusted free text. */
  CONTRACT_NOT_VALIDATED = 'CONTRACT_NOT_VALIDATED',
  /** The message is a reply; its meaning may depend on the ancestors. */
  REPLY_CONTEXT = 'REPLY_CONTEXT',
  /** The text refers to an earlier message ("same place", "another one"). */
  REPLY_REFERENCE = 'REPLY_REFERENCE',
  /** Claim linking itself was unsure (route roles, many-to-many, no location). */
  LINKING_INCOMPLETE = 'LINKING_INCOMPLETE',
  NO_CLAIMS = 'NO_CLAIMS',
  /** A place name has several candidate regions (top-tier tie). */
  AMBIGUOUS_LOCATION = 'AMBIGUOUS_LOCATION',
  /** INFO claims need horizon judgement and are left to RAG / LLM. */
  NON_THREAT_CLAIM = 'NON_THREAT_CLAIM',
  /** A claim is placed by the source default or country scope, not by a named place. */
  IMPLICIT_LOCATION = 'IMPLICIT_LOCATION',
  /** A claim has no hazard type, no location or a non-TARGET role. */
  INCOMPLETE_CLAIM = 'INCOMPLETE_CLAIM',
  /** A claim action is neither START nor an all-clear END. */
  UNCLEAR_ACTION = 'UNCLEAR_ACTION',
  CONFLICTING_ACTIONS = 'CONFLICTING_ACTIONS',
  /** More than one hazard type that specificity within one family cannot reduce. */
  MULTIPLE_HAZARD_TYPES = 'MULTIPLE_HAZARD_TYPES',
  /** A claim failed the ResolvedClaim contract. */
  INVALID_CLAIM = 'INVALID_CLAIM',
}

export interface DeterministicClaimGateInput {
  enabled: boolean;
  /** Claim hints from deterministic linking, in message order. */
  hints: ResolvedClaim[];
  /** Deterministic linking asked for the LLM. */
  linkingNeedsLlm: boolean;
  locationMentions: LocationMentionOccurrence[];
  ambiguousLocationCount: number;
  /** Normalized phrases of the ambiguous hits (top-tier ties). */
  ambiguousPhrases: readonly string[];
  contractMatched: boolean;
  contractValidated: boolean;
  isReply: boolean;
  hasReplyReference: boolean;
}

/** One place name tied between several regions at the top tier. */
export interface AmbiguityGroup {
  normalizedPhrase: string;
  start: number;
  end: number;
  regionIds: string[];
}

/**
 * The message would have been finalized but for top-tier ties: the claims
 * (the tied mentions still without a location) and the tied groups the
 * ambiguity agent has to decide.
 */
export interface AmbiguityOnlyClaims {
  claims: ResolvedClaim[];
  groups: AmbiguityGroup[];
}

export type DeterministicClaimGateResult =
  | { finalized: true; claims: ResolvedClaim[] }
  | {
      finalized: false;
      rejection: DeterministicClaimRejection;
      /** Set only when AMBIGUOUS_LOCATION is the one reason. */
      ambiguity?: AmbiguityOnlyClaims;
    };

/**
 * Decides whether deterministic claim hints are certain enough to be the
 * final answer: one hazard type (or one family reduced to its most specific
 * type), every place named and resolved to a single region, roles from the
 * route dictionary, START or an all-clear END, and no dependency on an
 * earlier message. Anything less certain is rejected with its reason so the
 * existing RAG / LLM path decides. Pure: no state is changed.
 *
 * When the only reason is a genuine top-tier tie (every unresolved mention
 * has two or more candidate regions, and every other check passes with the
 * tied claims complete except for their place), the AMBIGUOUS_LOCATION
 * rejection carries `ambiguity`: the claims and the tied groups, which is
 * all the ambiguity agent needs.
 */
export function evaluateDeterministicClaimGate(
  input: DeterministicClaimGateInput,
): DeterministicClaimGateResult {
  const rejection =
    contextRejection(input) ??
    (hasUnresolvedPlace(input)
      ? DeterministicClaimRejection.AMBIGUOUS_LOCATION
      : claimRejection(input.hints, shouldPersistClaim));
  if (rejection === DeterministicClaimRejection.AMBIGUOUS_LOCATION) {
    const ambiguity = ambiguityOnlyClaims(input);
    return ambiguity
      ? { finalized: false, rejection, ambiguity }
      : { finalized: false, rejection };
  }
  if (rejection) {
    return { finalized: false, rejection };
  }
  const typed = typedClaims(input.hints);
  return Array.isArray(typed)
    ? { finalized: true, claims: typed }
    : { finalized: false, rejection: typed };
}

function contextRejection(
  input: DeterministicClaimGateInput,
): DeterministicClaimRejection | null {
  if (!input.enabled) {
    return DeterministicClaimRejection.DISABLED;
  }
  if (input.contractMatched && !input.contractValidated) {
    return DeterministicClaimRejection.CONTRACT_NOT_VALIDATED;
  }
  if (input.isReply) {
    return DeterministicClaimRejection.REPLY_CONTEXT;
  }
  if (input.hasReplyReference) {
    return DeterministicClaimRejection.REPLY_REFERENCE;
  }
  if (input.linkingNeedsLlm) {
    return DeterministicClaimRejection.LINKING_INCOMPLETE;
  }
  if (input.hints.length === 0) {
    return DeterministicClaimRejection.NO_CLAIMS;
  }
  return null;
}

function hasUnresolvedPlace(input: DeterministicClaimGateInput): boolean {
  return (
    input.ambiguousLocationCount > 0 ||
    input.locationMentions.some((mention) => mention.resolvedHit == null)
  );
}

function claimRejection(
  hints: ResolvedClaim[],
  isComplete: (claim: ResolvedClaim) => boolean,
): DeterministicClaimRejection | null {
  if (hints.some((claim) => claim.kind !== SignalKind.THREAT)) {
    return DeterministicClaimRejection.NON_THREAT_CLAIM;
  }
  if (hints.some(isImplicitlyPlaced)) {
    return DeterministicClaimRejection.IMPLICIT_LOCATION;
  }
  if (!hints.every(isComplete)) {
    return DeterministicClaimRejection.INCOMPLETE_CLAIM;
  }
  if (
    hints.some(
      (claim) =>
        claim.action !== ThreatAction.START &&
        claim.action !== ThreatAction.END,
    )
  ) {
    return DeterministicClaimRejection.UNCLEAR_ACTION;
  }
  if (new Set(hints.map((claim) => claim.action)).size > 1) {
    return DeterministicClaimRejection.CONFLICTING_ACTIONS;
  }
  return null;
}

/** One hazard type and the ResolvedClaim contract, or the rejection. */
function typedClaims(
  hints: ResolvedClaim[],
): ResolvedClaim[] | DeterministicClaimRejection {
  const typed = withSingleHazardType(hints);
  if (!typed) {
    return DeterministicClaimRejection.MULTIPLE_HAZARD_TYPES;
  }
  const claims: ResolvedClaim[] = [];
  for (const [index, claim] of typed.entries()) {
    const parsed = ResolvedClaimSchema.safeParse({ ...claim, index });
    if (!parsed.success) {
      return DeterministicClaimRejection.INVALID_CLAIM;
    }
    claims.push(parsed.data);
  }
  return claims;
}

/**
 * The claims and tie groups when a genuine top-tier tie is the only reason
 * the gate rejects the message, otherwise null.
 */
function ambiguityOnlyClaims(
  input: DeterministicClaimGateInput,
): AmbiguityOnlyClaims | null {
  const groups = tiedGroups(input.locationMentions);
  if (!groups) {
    return null;
  }
  const tiedPhrases = new Set(groups.map((group) => group.normalizedPhrase));
  if (input.ambiguousPhrases.some((phrase) => !tiedPhrases.has(phrase))) {
    return null;
  }
  const isTied = (claim: ResolvedClaim) =>
    groups.some(
      (group) =>
        claim.locationMention.start === group.start &&
        claim.locationMention.end === group.end,
    );
  if (!input.hints.some(isTied)) {
    return null;
  }
  const rejection = claimRejection(input.hints, (claim) =>
    isTied(claim) ? isCompleteButPlace(claim) : shouldPersistClaim(claim),
  );
  if (rejection) {
    return null;
  }
  const claims = typedClaims(input.hints);
  return Array.isArray(claims) ? { claims, groups } : null;
}

/**
 * Every unresolved mention as a tie group, or null when there is none or
 * one of them has fewer than two candidate regions (not a tie).
 */
function tiedGroups(
  mentions: LocationMentionOccurrence[],
): AmbiguityGroup[] | null {
  const groups: AmbiguityGroup[] = [];
  for (const mention of mentions) {
    if (mention.resolvedHit != null) {
      continue;
    }
    const regionIds = [
      ...new Set(mention.candidates.map((hit) => hit.region.id)),
    ];
    if (regionIds.length < 2) {
      return null;
    }
    groups.push({
      normalizedPhrase: mention.normalizedPhrase,
      start: mention.start,
      end: mention.end,
      regionIds,
    });
  }
  return groups.length > 0 ? groups : null;
}

/** A TARGET threat claim with a known hazard type that only lacks its place. */
function isCompleteButPlace(claim: ResolvedClaim): boolean {
  return (
    !hasClaimLocation(claim.location) &&
    claim.locationMention.role === LocationMentionRole.TARGET &&
    hasKnownThreatType(claim)
  );
}

function isImplicitlyPlaced(claim: ResolvedClaim): boolean {
  return (
    claim.locationSource !== ClaimLocationSource.CURRENT ||
    claim.locationMention.text == null ||
    claim.locationMention.start == null
  );
}

/**
 * One hazard type is kept as is. A family root next to exactly one of its
 * sub-types ("storm ... tornado") resolves to the sub-type by specificity;
 * claims that become identical are merged. Anything else returns null.
 */
function withSingleHazardType(claims: ResolvedClaim[]): ResolvedClaim[] | null {
  const types = [
    ...new Set(claims.map((claim) => claim.threatType as ThreatType)),
  ];
  if (types.length === 1) {
    return claims;
  }
  const specific = types.filter((type) => THREAT_TYPE_PARENT[type] != null);
  const roots = types.filter((type) => THREAT_TYPE_PARENT[type] == null);
  const [child] = specific;
  if (
    specific.length !== 1 ||
    !child ||
    roots.some((root) => THREAT_TYPE_PARENT[child] !== root)
  ) {
    return null;
  }
  const merged: ResolvedClaim[] = [];
  const seen = new Set<string>();
  for (const claim of claims) {
    // A claim still waiting for its place is keyed by its mention, so two
    // tied mentions never merge.
    const place = hasClaimLocation(claim.location)
      ? [
          claim.location.countryId,
          claim.location.stateId,
          claim.location.communityId,
          claim.location.settlementId,
        ]
      : ['mention', claim.locationMention.start];
    const key = [claim.action, ...place].join('|');
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push({ ...claim, threatType: child });
  }
  return merged;
}
