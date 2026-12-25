import type { ClaimLocationSource } from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMeta,
} from '../claim-skeleton';

export interface ReplyAllowlistItem {
  rawMessageId: string;
  depth: number;
  regionIds: Set<string>;
}

/** Regions the current message may name, per location source. */
export interface LocationAllowlist {
  currentRegionIds: Set<string>;
  replyItems: ReplyAllowlistItem[];
  defaultRegionId: string | null;
}

/** The reply-chain message a claim's location (or antecedent) comes from. */
export interface ReplyProvenance {
  rawMessageId: string;
  replyDepth: number;
}

export type TransferStep<T> =
  { ok: true; value: T } | { ok: false; reasons: string[] };

/** One donor skeleton item being mapped onto the current message. */
export interface ClaimTransferContext {
  item: ClaimSkeletonItem;
  placeholder: string | null;
  /** The current message's mapping for `placeholder`, when it has one. */
  queryMeta: LocationPlaceholderMeta | undefined;
  allowlist: LocationAllowlist;
  currentRawMessageId: string | null;
  deterministicHints: ResolvedClaim[];
  /**
   * How many occurrences of each placeholder/source pair earlier items took:
   * repeated items take the next occurrence in text order.
   */
  usedOccurrences: Map<string, number>;
}

export interface TransferTarget {
  regionId: string | null;
  /** Set only for REPLY claims: the reply message the region was read from. */
  replyProvenance: ReplyProvenance | null;
}

/**
 * How a claim of one location source (CURRENT, REPLY, DEFAULT) moves from a
 * verified donor experience to the current message: which region it maps to
 * and which allowlist proves it, which text span becomes its mention, and
 * which geography the claim may carry. The resolver picks the strategy by
 * the skeleton item's `locationSource`.
 */
export interface ClaimTransferStrategy {
  readonly source: ClaimLocationSource;
  /** A placeholder the current message does not map is an EXTRA_LOC. */
  readonly requiresQueryPlaceholder: boolean;
  mapTarget(context: ClaimTransferContext): TransferStep<TransferTarget>;
  locationMention(
    context: ClaimTransferContext,
    antecedent: ReplyProvenance | null,
  ): ResolvedClaim['locationMention'];
  location(
    context: ClaimTransferContext,
    regionId: string | null,
    mention: ResolvedClaim['locationMention'],
  ): ResolvedClaim['location'];
}
