import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  RagMismatchReason,
  SignalKind,
  ThreatAction,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import {
  mostSpecificClaimLocation,
  placeholderForRegion,
  type LocationPlaceholderMapping,
} from './claim-skeleton';

export interface ClaimComparisonResult {
  exactMatch: boolean;
  mismatchReasons: RagMismatchReason[];
}

export function compareResolvedClaims(input: {
  candidate: ResolvedClaim[];
  reference: ResolvedClaim[];
  candidatePlaceholders: LocationPlaceholderMapping;
  referencePlaceholders: LocationPlaceholderMapping;
}): ClaimComparisonResult {
  const reasons = new Set<RagMismatchReason>();
  const candidate = [...input.candidate];
  const reference = [...input.reference];
  if (candidate.length !== reference.length) {
    reasons.add(RagMismatchReason.CLAIM_COUNT);
  }
  const unusedReference = reference.map((claim, index) => ({ claim, index }));
  for (const left of candidate) {
    const matchIndex = unusedReference.findIndex((item) =>
      claimsAlign(
        left,
        item.claim,
        input.candidatePlaceholders,
        input.referencePlaceholders,
      ),
    );
    if (matchIndex < 0) {
      const closest = unusedReference[0]?.claim;
      if (closest) {
        collectFieldMismatches(
          left,
          closest,
          input.candidatePlaceholders,
          input.referencePlaceholders,
          reasons,
        );
        unusedReference.shift();
      } else {
        reasons.add(RagMismatchReason.CLAIM_COUNT);
      }
      continue;
    }
    unusedReference.splice(matchIndex, 1);
  }
  if (unusedReference.length > 0) {
    reasons.add(RagMismatchReason.CLAIM_COUNT);
  }
  return {
    exactMatch: reasons.size === 0,
    mismatchReasons: [...reasons],
  };
}

function claimsAlign(
  left: ResolvedClaim,
  right: ResolvedClaim,
  leftMap: LocationPlaceholderMapping,
  rightMap: LocationPlaceholderMapping,
): boolean {
  return fieldMismatches(left, right, leftMap, rightMap).length === 0;
}

function collectFieldMismatches(
  left: ResolvedClaim,
  right: ResolvedClaim,
  leftMap: LocationPlaceholderMapping,
  rightMap: LocationPlaceholderMapping,
  reasons: Set<RagMismatchReason>,
): void {
  for (const reason of fieldMismatches(left, right, leftMap, rightMap)) {
    reasons.add(reason);
  }
}

interface ClaimSide {
  claim: ResolvedClaim;
  mapping: LocationPlaceholderMapping;
}

/** Compared value per mismatch reason, in reporting order. */
const FIELD_CHECKS: ReadonlyArray<
  readonly [RagMismatchReason, (side: ClaimSide) => unknown]
> = [
  [RagMismatchReason.KIND, ({ claim }) => claim.kind],
  [RagMismatchReason.ACTION, ({ claim }) => claim.action],
  [RagMismatchReason.THREAT_TYPE, ({ claim }) => claim.threatType ?? null],
  [
    RagMismatchReason.LOCATION,
    ({ claim, mapping }) => placeholderOf(claim, mapping),
  ],
  [RagMismatchReason.LOCATION_ROLE, ({ claim }) => roleOf(claim)],
  [RagMismatchReason.LOCATION_SOURCE, ({ claim }) => sourceOf(claim)],
  [RagMismatchReason.CONTEXT_RELATION, ({ claim }) => relationOf(claim)],
  [RagMismatchReason.DIRECTION, ({ claim }) => claim.movementDirection ?? null],
  [RagMismatchReason.INFO_HORIZON, ({ claim }) => claim.infoHorizon ?? null],
  [
    RagMismatchReason.FORECAST,
    ({ claim }) =>
      JSON.stringify([
        claim.earliestMinutes ?? null,
        claim.latestMinutes ?? null,
      ]),
  ],
];

function fieldMismatches(
  left: ResolvedClaim,
  right: ResolvedClaim,
  leftMap: LocationPlaceholderMapping,
  rightMap: LocationPlaceholderMapping,
): RagMismatchReason[] {
  const leftSide = { claim: left, mapping: leftMap };
  const rightSide = { claim: right, mapping: rightMap };
  return FIELD_CHECKS.filter(
    ([, valueOf]) => valueOf(leftSide) !== valueOf(rightSide),
  ).map(([reason]) => reason);
}

function placeholderOf(
  claim: ResolvedClaim,
  mapping: LocationPlaceholderMapping,
): string | null {
  const target = mostSpecificClaimLocation(claim);
  return target.regionId
    ? placeholderForRegion(mapping, target.regionId)
    : null;
}

function roleOf(claim: ResolvedClaim): LocationMentionRole {
  return claim.locationMention?.role ?? LocationMentionRole.TARGET;
}

function sourceOf(claim: ResolvedClaim): ClaimLocationSource {
  return claim.locationSource ?? ClaimLocationSource.CURRENT;
}

function relationOf(claim: ResolvedClaim): ClaimContextRelation {
  return claim.contextRelation ?? ClaimContextRelation.NONE;
}

export function falseEndMismatches(input: {
  candidate: ResolvedClaim[];
  reference: ResolvedClaim[];
}): boolean {
  const referenceEnds = input.reference.filter(
    (claim) =>
      claim.kind === SignalKind.THREAT && claim.action === ThreatAction.END,
  );
  const unused = [...referenceEnds];
  for (const claim of input.candidate) {
    if (claim.kind !== SignalKind.THREAT || claim.action !== ThreatAction.END) {
      continue;
    }
    const matchIndex = unused.findIndex((reference) =>
      endClaimsAlign(claim, reference),
    );
    if (matchIndex < 0) {
      return true;
    }
    unused.splice(matchIndex, 1);
  }
  return false;
}

function endClaimsAlign(left: ResolvedClaim, right: ResolvedClaim): boolean {
  const leftTarget = mostSpecificClaimLocation(left);
  const rightTarget = mostSpecificClaimLocation(right);
  return (
    (left.threatType ?? null) === (right.threatType ?? null) &&
    leftTarget.scopeType === rightTarget.scopeType &&
    leftTarget.regionId === rightTarget.regionId
  );
}
