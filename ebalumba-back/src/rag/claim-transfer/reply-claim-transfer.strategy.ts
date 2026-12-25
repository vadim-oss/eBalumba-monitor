import { ClaimLocationSource } from '../../common/enums';
import type {
  ClaimTransferContext,
  ClaimTransferStrategy,
  ReplyProvenance,
  TransferStep,
  TransferTarget,
} from './claim-transfer.strategy';
import {
  exactReplyItem,
  locationFromScope,
  mentionFromOccurrence,
  occurrencesWithSource,
  queryRegionId,
  rejected,
  selectReplyProvenance,
  takeOccurrence,
} from './claim-transfer.shared';

/**
 * REPLY claims name a place from the reply chain: the placeholder must have
 * a reply occurrence, that reply message and depth must be exactly one item
 * of the allowlist, and the region must belong to that item. The claim keeps
 * the reply message and depth it was read from; the donor's ids never carry
 * over.
 */
export const replyClaimTransferStrategy: ClaimTransferStrategy = {
  source: ClaimLocationSource.REPLY,
  requiresQueryPlaceholder: true,

  mapTarget(context: ClaimTransferContext): TransferStep<TransferTarget> {
    const provenance = selectReplyProvenance(context.queryMeta);
    if (!provenance) {
      return rejected('SOURCE_MISMATCH');
    }
    const regionId = queryRegionId(context);
    const replyItem = exactReplyItem(
      context.allowlist,
      provenance.rawMessageId,
      provenance.replyDepth,
    );
    if (!regionId || !replyItem || !replyItem.regionIds.has(regionId)) {
      return rejected('ALLOWLIST');
    }
    return { ok: true, value: { regionId, replyProvenance: provenance } };
  },

  locationMention(
    context: ClaimTransferContext,
    antecedent: ReplyProvenance | null,
  ) {
    const all = occurrencesWithSource(context, ClaimLocationSource.REPLY);
    const fromAntecedent = antecedent
      ? all.filter(
          (item) =>
            item.rawMessageId === antecedent.rawMessageId &&
            item.replyDepth === antecedent.replyDepth,
        )
      : [];
    const candidates = fromAntecedent.length > 0 ? fromAntecedent : all;
    return mentionFromOccurrence(
      takeOccurrence(
        context,
        candidates,
        `${ClaimLocationSource.REPLY}|${antecedent?.rawMessageId ?? ''}:${
          antecedent?.replyDepth ?? ''
        }`,
      ),
      context,
    );
  },

  location(context, regionId) {
    return locationFromScope(context.item.scopeType, regionId);
  },
};
