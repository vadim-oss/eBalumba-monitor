import { ClaimLocationSource } from '../../common/enums';
import type { ClaimTransferStrategy } from './claim-transfer.strategy';
import { currentClaimTransferStrategy } from './current-claim-transfer.strategy';
import { defaultClaimTransferStrategy } from './default-claim-transfer.strategy';
import { replyClaimTransferStrategy } from './reply-claim-transfer.strategy';

export const CLAIM_TRANSFER_STRATEGIES: Readonly<
  Record<ClaimLocationSource, ClaimTransferStrategy>
> = {
  [ClaimLocationSource.CURRENT]: currentClaimTransferStrategy,
  [ClaimLocationSource.REPLY]: replyClaimTransferStrategy,
  [ClaimLocationSource.DEFAULT]: defaultClaimTransferStrategy,
};

const KNOWN_SOURCES = new Set<string>(Object.values(ClaimLocationSource));

/** Null for a location source outside the enum (a malformed stored skeleton). */
export function claimTransferStrategyFor(
  source: ClaimLocationSource,
): ClaimTransferStrategy | null {
  return KNOWN_SOURCES.has(source) ? CLAIM_TRANSFER_STRATEGIES[source] : null;
}
