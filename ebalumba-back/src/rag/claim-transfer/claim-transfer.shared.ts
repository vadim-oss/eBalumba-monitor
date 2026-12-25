import { ClaimLocationSource, ThreatScope } from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  occurrencesOf,
  type LocationPlaceholderMeta,
  type LocationPlaceholderOccurrence,
} from '../claim-skeleton';
import { isLocationPlaceholderLabel } from '../hierarchical-placeholders';
import type {
  ClaimTransferContext,
  LocationAllowlist,
  ReplyAllowlistItem,
  ReplyProvenance,
  TransferStep,
} from './claim-transfer.strategy';

export function rejected<T>(reason: string): TransferStep<T> {
  return { ok: false, reasons: [reason] };
}

/** Region of the item's placeholder in the current message, if mapped. */
export function queryRegionId(context: ClaimTransferContext): string | null {
  return context.placeholder ? (context.queryMeta?.regionId ?? null) : null;
}

/**
 * The reply-chain occurrence of a placeholder, preferring `preferredDepth`
 * when given; null when no occurrence names a reply message and depth.
 */
export function selectReplyProvenance(
  meta: LocationPlaceholderMeta | undefined,
  preferredDepth?: number | null,
): ReplyProvenance | null {
  const reply = occurrencesOf(meta).filter(
    (item) =>
      item.provenance === ClaimLocationSource.REPLY &&
      item.rawMessageId &&
      item.replyDepth != null,
  );
  const preferred =
    preferredDepth != null
      ? reply.filter((item) => item.replyDepth === preferredDepth)
      : reply;
  const chosen = preferred[0] ?? reply[0];
  if (!chosen?.rawMessageId || chosen.replyDepth == null) {
    return null;
  }
  return { rawMessageId: chosen.rawMessageId, replyDepth: chosen.replyDepth };
}

/** The one allowlisted reply item at exactly this message and depth. */
export function exactReplyItem(
  allowlist: LocationAllowlist,
  rawMessageId: string,
  depth: number,
): ReplyAllowlistItem | null {
  const matches = allowlist.replyItems.filter(
    (item) => item.rawMessageId === rawMessageId && item.depth === depth,
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

export function occurrencesWithSource(
  context: ClaimTransferContext,
  source: ClaimLocationSource,
): LocationPlaceholderOccurrence[] {
  return occurrencesOf(context.queryMeta).filter(
    (item) => item.provenance === source,
  );
}

/**
 * Takes the next unused candidate for `scope` (the last one again once all
 * are used) and records the use.
 */
export function takeOccurrence(
  context: ClaimTransferContext,
  candidates: LocationPlaceholderOccurrence[],
  scope: string,
): LocationPlaceholderOccurrence | null {
  const key = `${context.placeholder ?? ''}|${scope}`;
  const used = context.usedOccurrences.get(key) ?? 0;
  const chosen = candidates[used] ?? candidates[candidates.length - 1] ?? null;
  context.usedOccurrences.set(key, used + 1);
  return chosen;
}

/** The mention span of the current query; placeholder labels never become mention text. */
export function mentionFromOccurrence(
  occurrence: LocationPlaceholderOccurrence | null,
  context: ClaimTransferContext,
): ResolvedClaim['locationMention'] {
  const raw = occurrence?.mentionText ?? null;
  return {
    text: raw && !isLocationPlaceholderLabel(raw) ? raw : null,
    start: occurrence?.start ?? null,
    end: occurrence?.end ?? null,
    role: context.item.role,
  };
}

export function locationFromScope(
  scope: ThreatScope | null,
  regionId: string | null,
): ResolvedClaim['location'] {
  return {
    countryId: scope === ThreatScope.COUNTRY ? regionId : null,
    stateId: scope === ThreatScope.STATE ? regionId : null,
    communityId: scope === ThreatScope.COMMUNITY ? regionId : null,
    settlementId: scope === ThreatScope.SETTLEMENT ? regionId : null,
  };
}
