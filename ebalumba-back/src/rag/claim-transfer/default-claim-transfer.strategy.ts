import { ClaimLocationSource } from '../../common/enums';
import type {
  ClaimTransferContext,
  ClaimTransferStrategy,
  TransferStep,
  TransferTarget,
} from './claim-transfer.strategy';
import { locationFromScope, rejected } from './claim-transfer.shared';

/**
 * DEFAULT claims carry no place from the text: they fall back to the
 * source's default region, so the mapped region must be exactly that region
 * and the mention stays empty.
 */
export const defaultClaimTransferStrategy: ClaimTransferStrategy = {
  source: ClaimLocationSource.DEFAULT,
  requiresQueryPlaceholder: false,

  mapTarget(context: ClaimTransferContext): TransferStep<TransferTarget> {
    const defaultRegionId = context.allowlist.defaultRegionId;
    const regionId = context.placeholder
      ? (context.queryMeta?.regionId ?? null)
      : defaultRegionId;
    if (!regionId || !defaultRegionId || regionId !== defaultRegionId) {
      return rejected('ALLOWLIST');
    }
    return { ok: true, value: { regionId, replyProvenance: null } };
  },

  locationMention(context: ClaimTransferContext) {
    return { text: null, start: null, end: null, role: context.item.role };
  },

  location(context, regionId) {
    return locationFromScope(context.item.scopeType, regionId);
  },
};
