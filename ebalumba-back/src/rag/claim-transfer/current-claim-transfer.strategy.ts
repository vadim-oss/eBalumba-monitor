import { ClaimLocationSource, ThreatScope } from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type {
  ClaimTransferContext,
  ClaimTransferStrategy,
  TransferStep,
  TransferTarget,
} from './claim-transfer.strategy';
import {
  locationFromScope,
  mentionFromOccurrence,
  occurrencesWithSource,
  queryRegionId,
  rejected,
  takeOccurrence,
} from './claim-transfer.shared';

/**
 * CURRENT claims name a place written in the current message: the region
 * must be one the current message resolved, the mention is that span, and
 * parent geography comes only from trusted deterministic hints.
 */
export const currentClaimTransferStrategy: ClaimTransferStrategy = {
  source: ClaimLocationSource.CURRENT,
  requiresQueryPlaceholder: true,

  mapTarget(context: ClaimTransferContext): TransferStep<TransferTarget> {
    const regionId = queryRegionId(context);
    if (!regionId || !context.allowlist.currentRegionIds.has(regionId)) {
      return rejected('ALLOWLIST');
    }
    return { ok: true, value: { regionId, replyProvenance: null } };
  },

  locationMention(context: ClaimTransferContext) {
    const all = occurrencesWithSource(context, ClaimLocationSource.CURRENT);
    const currentId = context.currentRawMessageId;
    const own = currentId
      ? all.filter(
          (item) =>
            item.rawMessageId == null || item.rawMessageId === currentId,
        )
      : [];
    const candidates = own.length > 0 ? own : all;
    return mentionFromOccurrence(
      takeOccurrence(
        context,
        candidates,
        `${ClaimLocationSource.CURRENT}|${currentId ?? ''}`,
      ),
      context,
    );
  },

  location(context, regionId, mention) {
    return withTrustedCurrentParents(
      locationFromScope(context.item.scopeType, regionId),
      { context, regionId, mention },
    );
  },
};

/**
 * Parent geography (state, country) of a CURRENT community target, taken only
 * from the trusted deterministic claim hints of the current message, the same
 * hierarchy the LLM path builds from the resolved alias hit. A hint proves the
 * target when it is CURRENT, names exactly this community (not a settlement in
 * it), sits on the same mention span and carries both parents. Several hints
 * for that mention count as one only when they agree on both parents. Anything
 * else keeps the community alone; donor experiences never supply geography.
 */
function withTrustedCurrentParents(
  location: ResolvedClaim['location'],
  input: {
    context: ClaimTransferContext;
    regionId: string | null;
    mention: ResolvedClaim['locationMention'];
  },
): ResolvedClaim['location'] {
  const { start, end } = input.mention;
  if (
    input.context.item.scopeType !== ThreatScope.COMMUNITY ||
    !input.regionId ||
    start == null ||
    end == null
  ) {
    return location;
  }
  const matching = input.context.deterministicHints.filter(
    (hint) =>
      (hint.locationSource ?? ClaimLocationSource.CURRENT) ===
        ClaimLocationSource.CURRENT &&
      hint.location.communityId === input.regionId &&
      hint.location.settlementId == null &&
      hint.locationMention.start === start &&
      hint.locationMention.end === end,
  );
  const parents = new Set(
    matching.map(
      (hint) =>
        `${hint.location.stateId ?? ''}|${hint.location.countryId ?? ''}`,
    ),
  );
  const proven = matching[0];
  if (
    !proven ||
    parents.size !== 1 ||
    !proven.location.stateId ||
    !proven.location.countryId
  ) {
    return location;
  }
  return {
    ...location,
    countryId: proven.location.countryId,
    stateId: proven.location.stateId,
  };
}
