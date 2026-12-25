import { ResolutionMethod, isRagAcceptedFinal } from '../../common/enums';
import { ambiguityAgentSkipReason } from '../claims/ambiguity-routing';
import { shouldAttemptLocalRag } from '../claims/reply-context-routing';
import type { ProcessingState } from '../state/processing-state';

/**
 * The routing decisions of the understanding graph, one pure function per
 * conditional edge. Each returns a route label; the graph maps labels to the
 * next node, so the labels are also the edge captions of the diagram.
 */

export type FinalizationRoute =
  'contractFinalized' | 'deterministicFinalized' | 'ambiguityOnly' | 'open';

/**
 * A message finalized before retrieval skips Local RAG and the claim-linking
 * LLM: by a validated trusted contract (RULE), or by the deterministic claim
 * gate for free text (DETERMINISTIC). Both set
 * `deterministicFinalizationEligible` in `linkClaims`. A message the gate
 * rejected only for a top-tier tie (`AMBIGUITY_AGENT_CLAIMS_REASON`, AI on)
 * goes straight to the ambiguity agent, also skipping Local RAG and the LLM.
 * Both skips are the one predicate the node guards use
 * (`retrievalSkipReason`).
 */
export function routeAfterFinalization(
  state: ProcessingState,
): FinalizationRoute {
  if (!state.decision.deterministicFinalizationEligible) {
    return shouldAttemptLocalRag(state) ? 'open' : 'ambiguityOnly';
  }
  return state.decision.resolutionMethod === ResolutionMethod.DETERMINISTIC
    ? 'deterministicFinalized'
    : 'contractFinalized';
}

export type LocalRagRoute = 'localRagAccepted' | 'needsLlm';

/**
 * An accepted Local RAG result (claims applied, or a final accepted
 * decision) replaces the claim-linking LLM call.
 */
export function routeAfterLocalRag(state: ProcessingState): LocalRagRoute {
  return state.decision.resolutionMethod === ResolutionMethod.LOCAL_RAG ||
    isRagAcceptedFinal(state.rag.decision)
    ? 'localRagAccepted'
    : 'needsLlm';
}

export type AmbiguityRoute = 'ambiguous' | 'settled';

/**
 * After classification the ambiguity agent runs for a message decided by a
 * contract or Local RAG (the claim-linking LLM did not run) whose claims
 * still need one of the ambiguous places (a top-tier tie between same-named
 * regions).
 */
export function routeAfterClassification(
  state: ProcessingState,
): AmbiguityRoute {
  return ambiguityAgentSkipReason(state) === null ? 'ambiguous' : 'settled';
}
