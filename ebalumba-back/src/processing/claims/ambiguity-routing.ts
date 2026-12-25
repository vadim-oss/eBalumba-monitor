import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  LocationMentionRole,
  MessageDecision,
  ResolutionMethod,
} from '../../common/enums';
import type { ProcessingState } from '../state/processing-state';
import { hasClaimLocation } from './location-from-hit';
import { lacksThreatType } from './should-persist-claim';
import { decidedByLocalRagReason } from './local-rag-decision';

/**
 * The agent only runs for a message still open after Local RAG and the
 * claim-linking LLM whose claims need one of the ambiguous places.
 */
export function ambiguityAgentSkipReason(
  state: ProcessingState,
): string | null {
  const decidedByLocalRag = decidedByLocalRagReason(state);
  if (decidedByLocalRag) {
    return decidedByLocalRag;
  }
  if (
    state.llm.claimLinkingInvoked ||
    state.decision.resolutionMethod === ResolutionMethod.LLM
  ) {
    return 'claim-linking LLM already ran';
  }
  if (state.decision.messageDecision === MessageDecision.NON_ACTIONABLE) {
    return 'message is non-actionable';
  }
  if (!hasViableClaimNeedingAmbiguity(state)) {
    return 'no claim needs an ambiguous place';
  }
  return null;
}

function hasViableClaimNeedingAmbiguity(state: ProcessingState): boolean {
  if (state.location.ambiguousHits.length === 0) {
    return false;
  }
  return state.claims.resolved.some(claimNeedsLocationAmbiguity);
}

function claimNeedsLocationAmbiguity(claim: ResolvedClaim): boolean {
  if (lacksThreatType(claim)) {
    return false;
  }
  if (
    claim.locationMention?.role != null &&
    claim.locationMention.role !== LocationMentionRole.TARGET
  ) {
    return false;
  }
  return !hasClaimLocation(claim.location);
}
