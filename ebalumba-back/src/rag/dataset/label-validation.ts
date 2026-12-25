import { Logger } from '@nestjs/common';
import { ClaimLocationSource, ClaimRejectionReason } from '../../common/enums';
import { ResolvedClaimSchema } from '../../ai/schemas/resolved-claim.schema';
import type { LinkedClaimItem } from '../../ai/schemas/claim-linking.schema';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { allowedRegionIds } from '../../ai/agents/claim-linking.context';
import {
  prepareLinkedClaim,
  type AcceptedLinkedClaim,
} from '../../ai/agents/claim-linking.prepare';
import {
  toResolvedLinkedClaim,
  uniqueDirectionTargetMentions,
} from '../../ai/agents/claim-linking.resolved';
import type { ProcessingState } from '../../processing/state/processing-state';
import { rejectedLinkedClaim } from '../../processing/claims/rejected-claim';

const logger = new Logger('DatasetLabelValidation');

/** A refused labeled claim: the snapshot live claim linking records for it. */
export type RejectedLabeledClaim = ReturnType<typeof rejectedLinkedClaim>;

/**
 * Labeled claims checked against a processing state exactly as live claim
 * linking checks model claims: allowlist, location source, reply provenance,
 * mention role and the ResolvedClaim contract. Accepted claims are resolved
 * the same way (location from the matched mention, movement direction from
 * the text); every refused item is listed in `rejected`.
 */
export function linkLabeledClaims(
  items: LinkedClaimItem[],
  state: ProcessingState,
): { claims: ResolvedClaim[]; rejected: RejectedLabeledClaim[] } {
  const allowed = allowedRegionIds(state);
  const rejected: RejectedLabeledClaim[] = [];
  const accepted: AcceptedLinkedClaim[] = [];
  items.forEach((item, index) => {
    const prepared = prepareLinkedClaim(item, index, state, allowed, logger);
    if ('rejected' in prepared) {
      rejected.push(prepared.rejected);
      return;
    }
    accepted.push(prepared.accepted);
  });
  const directionTargetMentions = uniqueDirectionTargetMentions(
    accepted
      .filter((entry) => entry.locationSource !== ClaimLocationSource.REPLY)
      .map((entry) => entry.mention),
  );
  const claims: ResolvedClaim[] = [];
  for (const entry of accepted) {
    const resolved = toResolvedLinkedClaim(
      entry,
      state,
      directionTargetMentions,
    );
    const parsed = ResolvedClaimSchema.safeParse(resolved);
    if (!parsed.success) {
      rejected.push(
        rejectedLinkedClaim({
          index: entry.index,
          item: entry.item,
          reason: ClaimRejectionReason.INVALID_SCHEMA,
        }),
      );
      continue;
    }
    claims.push(parsed.data);
  }
  return { claims, rejected };
}
