import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import {
  occurrencesOf,
  type ClaimSkeletonItem,
  type LocationPlaceholderMapping,
} from './claim-skeleton';

export type DonorAntecedentFailure =
  /** Skeleton item and claim name different antecedent messages or depths. */
  | 'CONTEXT_CONFLICT'
  /** Neither the skeleton item nor the claim names the antecedent. */
  | 'CONTEXT_MISSING'
  /** No placeholder occurrence belongs to the named antecedent. */
  | 'ANTECEDENT_UNBOUND';

export type DonorAntecedentBinding =
  | { ok: true; placeholder: string; rawMessageId: string; replyDepth: number }
  | { ok: false; failure: DonorAntecedentFailure };

type ClaimContext = Pick<
  ClaimSkeletonItem,
  'contextRawMessageId' | 'replyDepth'
>;

/**
 * Whether a skeleton item and its stored claim disagree about the reply
 * antecedent. A field missing on one side is not a conflict.
 */
export function claimContextConflict(
  item: ClaimContext,
  claim: Pick<ResolvedClaim, 'contextRawMessageId' | 'replyDepth'> | undefined,
): boolean {
  return Boolean(
    (item.contextRawMessageId &&
      claim?.contextRawMessageId &&
      item.contextRawMessageId !== claim.contextRawMessageId) ||
    (item.replyDepth != null &&
      claim?.replyDepth != null &&
      item.replyDepth !== claim.replyDepth),
  );
}

/**
 * Binds a REROUTE/CONTINUATION donor experience to the placeholder of its
 * reply antecedent: the stored message id and depth must name an occurrence
 * in the donor's own mapping. Shared by the resolver (remapping a donor onto
 * the query) and the integrity validator (whether a row can be a donor).
 */
export function bindDonorAntecedent(
  item: ClaimContext,
  claim: Pick<ResolvedClaim, 'contextRawMessageId' | 'replyDepth'> | undefined,
  mapping: LocationPlaceholderMapping,
): DonorAntecedentBinding {
  if (claimContextConflict(item, claim)) {
    return { ok: false, failure: 'CONTEXT_CONFLICT' };
  }
  const rawMessageId = firstPresent(
    item.contextRawMessageId,
    claim?.contextRawMessageId,
  );
  const replyDepth = firstPresentNumber(item.replyDepth, claim?.replyDepth);
  if (!rawMessageId || replyDepth == null) {
    return { ok: false, failure: 'CONTEXT_MISSING' };
  }
  const placeholder = Object.entries(mapping).find(([, meta]) =>
    occurrenceMatchesAntecedent(meta, rawMessageId, replyDepth),
  )?.[0];
  if (!placeholder) {
    return { ok: false, failure: 'ANTECEDENT_UNBOUND' };
  }
  return { ok: true, placeholder, rawMessageId, replyDepth };
}

function occurrenceMatchesAntecedent(
  meta: LocationPlaceholderMapping[string] | undefined,
  rawMessageId: string,
  replyDepth: number,
): boolean {
  return occurrencesOf(meta).some(
    (item) =>
      item.rawMessageId === rawMessageId && item.replyDepth === replyDepth,
  );
}

function firstPresent(
  left?: string | null,
  right?: string | null,
): string | null {
  return left || right || null;
}

function firstPresentNumber(
  left?: number | null,
  right?: number | null,
): number | null {
  if (typeof left === 'number' && Number.isFinite(left)) {
    return left;
  }
  if (typeof right === 'number' && Number.isFinite(right)) {
    return right;
  }
  return null;
}
