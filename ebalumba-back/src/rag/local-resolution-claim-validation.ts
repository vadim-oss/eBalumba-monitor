import { unique } from './rag-snapshot-fields';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
} from '../common/enums';
import { ResolvedClaimSchema } from '../ai/schemas/resolved-claim.schema';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { matchingReplyContextItem } from '../processing/claims/reply-context-routing';
import { shouldPersistClaim } from '../processing/claims/should-persist-claim';
import { hasClaimLocation } from '../processing/claims/location-from-hit';
import type { LocationAllowlist } from './local-experience-resolver';
import { mostSpecificClaimLocation } from './claim-skeleton';

/**
 * Final gate over transferred claims: every claim must parse, keep the
 * relation and info/threat invariants, stay inside the allowlist of its
 * location source and be persistable. One failing claim rejects them all.
 */
export function validateGateClaims(
  claims: ResolvedClaim[],
  allowlist: LocationAllowlist,
): { ok: boolean; claims: ResolvedClaim[]; reasons: string[] } {
  const reasons: string[] = [];
  const accepted: ResolvedClaim[] = [];
  for (const claim of claims) {
    const parsed = ResolvedClaimSchema.safeParse(claim);
    if (!parsed.success) {
      reasons.push('ZOD_VALIDATION');
      continue;
    }
    const rejections = claimRejectionReasons(parsed.data, allowlist);
    if (rejections.length > 0) {
      reasons.push(...rejections);
      continue;
    }
    accepted.push(parsed.data);
  }
  if (reasons.length > 0 || accepted.length !== claims.length) {
    return {
      ok: false,
      claims: [],
      reasons: unique(reasons.length > 0 ? reasons : ['BUSINESS_VALIDATION']),
    };
  }
  return { ok: true, claims: accepted, reasons: [] };
}

/** Reasons of the first failing check of one parsed claim, in check order. */
function claimRejectionReasons(
  row: ResolvedClaim,
  allowlist: LocationAllowlist,
): string[] {
  const relationReasons = relationInvariantReasons(row, allowlist);
  if (relationReasons.length > 0) {
    return relationReasons;
  }
  const sourceReason = locationSourceReason(row, allowlist);
  if (sourceReason) {
    return [sourceReason];
  }
  if (!isPersistable(row)) {
    return ['NON_PERSISTABLE_CLAIM'];
  }
  return infoThreatInvariantReasons(row);
}

/** The most specific claim region must be allowed for its location source. */
function locationSourceReason(
  row: ResolvedClaim,
  allowlist: LocationAllowlist,
): string | null {
  const { regionId } = mostSpecificClaimLocation(row);
  switch (row.locationSource) {
    case ClaimLocationSource.CURRENT:
      return regionId && allowlist.currentRegionIds.has(regionId)
        ? null
        : 'ALLOWLIST';
    case ClaimLocationSource.REPLY:
      return replyRegionAllowed(row, regionId, allowlist)
        ? null
        : 'SOURCE_MISMATCH';
    case ClaimLocationSource.DEFAULT:
      return regionId && regionId === allowlist.defaultRegionId
        ? null
        : 'ALLOWLIST';
    default:
      return null;
  }
}

function replyRegionAllowed(
  row: ResolvedClaim,
  regionId: string | null | undefined,
  allowlist: LocationAllowlist,
): boolean {
  const replyItem = matchingReplyContextItem(allowlist.replyItems, {
    contextRawMessageId: row.contextRawMessageId,
    replyDepth: row.replyDepth,
  });
  if (!replyItem) {
    return false;
  }
  return (
    !regionId ||
    allowlist.replyItems.some(
      (item) =>
        item.rawMessageId === replyItem.rawMessageId &&
        item.depth === replyItem.depth &&
        item.regionIds.has(regionId),
    )
  );
}

function isPersistable(row: ResolvedClaim): boolean {
  return (
    row.locationMention.role === LocationMentionRole.TARGET &&
    hasClaimLocation(row.location) &&
    shouldPersistClaim(row)
  );
}

function relationInvariantReasons(
  row: ResolvedClaim,
  allowlist: LocationAllowlist,
): string[] {
  if (
    row.locationSource === ClaimLocationSource.REPLY &&
    row.contextRelation === ClaimContextRelation.NONE
  ) {
    return ['BUSINESS_VALIDATION'];
  }
  if (
    row.locationSource !== ClaimLocationSource.REPLY &&
    row.contextRelation === ClaimContextRelation.NONE &&
    (row.replyDepth != null || row.contextRawMessageId != null)
  ) {
    return ['BUSINESS_VALIDATION'];
  }
  if (
    row.contextRelation === ClaimContextRelation.REROUTE ||
    row.contextRelation === ClaimContextRelation.CONTINUATION
  ) {
    if (!row.contextRawMessageId || row.replyDepth == null) {
      return ['SOURCE_MISMATCH'];
    }
    const ancestor = matchingReplyContextItem(allowlist.replyItems, {
      contextRawMessageId: row.contextRawMessageId,
      replyDepth: row.replyDepth,
    });
    if (!ancestor) {
      return ['SOURCE_MISMATCH'];
    }
  }
  return [];
}

function infoThreatInvariantReasons(row: ResolvedClaim): string[] {
  if (row.kind === SignalKind.THREAT && row.threatType == null) {
    return ['BUSINESS_VALIDATION'];
  }
  if (
    row.kind === SignalKind.THREAT &&
    (row.infoHorizon != null ||
      row.earliestMinutes != null ||
      row.latestMinutes != null)
  ) {
    return ['BUSINESS_VALIDATION'];
  }
  if (
    (row.earliestMinutes != null || row.latestMinutes != null) &&
    row.kind !== SignalKind.INFO
  ) {
    return ['BUSINESS_VALIDATION'];
  }
  return [];
}
