import { ResolutionMethod, isRagAcceptedFinal } from '../../common/enums';
import type { ProcessingState } from '../state/processing-state';

/**
 * Why a node after Local RAG has nothing left to decide, or null when Local
 * RAG left the message open: its claims or its NON_ACTIONABLE decision were
 * applied (`resolutionMethod` LOCAL_RAG), or its gate decision is final on
 * its own. Shared by the claim-linking LLM, classification, the ambiguity
 * agent and confidence, so the four guards cannot drift apart.
 */
export function decidedByLocalRagReason(state: ProcessingState): string | null {
  if (state.decision.resolutionMethod === ResolutionMethod.LOCAL_RAG) {
    return 'resolved by local RAG';
  }
  if (isRagAcceptedFinal(state.rag.decision)) {
    return 'local RAG decision is final';
  }
  return null;
}
