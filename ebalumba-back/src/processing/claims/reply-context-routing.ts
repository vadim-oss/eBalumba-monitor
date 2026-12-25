import { ThreatAction } from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { shouldPersistClaim } from './should-persist-claim';
import { AMBIGUITY_AGENT_CLAIMS_REASON } from './deterministic-claim-gate';
import type { ProcessingState } from '../state/processing-state';

export const REPLY_CONTEXT_LLM_REASON = 'reply_context_required';

export function shouldLoadReplyContextChain(state: ProcessingState): boolean {
  return Boolean(state.message.raw.replyToExternalMessageId);
}

export function contextResolutionRequired(state: ProcessingState): boolean {
  return state.reply.chain.length > 0;
}

/**
 * Why a message goes around Local RAG and the claim-linking LLM, or null
 * when it is open to both: it was finalized before retrieval (a validated
 * trusted contract or the deterministic claim gate), or the gate rejected it
 * only for a top-tier location tie, which the ambiguity agent settles on its
 * own. The graph routes on this (`routeAfterFinalization`) and the two nodes
 * guard on it, so a node called on its own skips exactly what the graph
 * routes around.
 */
export function retrievalSkipReason(state: ProcessingState): string | null {
  if (state.decision.deterministicFinalizationEligible) {
    return 'finalized before local RAG';
  }
  if (state.claims.linkReason === AMBIGUITY_AGENT_CLAIMS_REASON) {
    return 'routed to the ambiguity agent';
  }
  return null;
}

export function shouldAttemptLocalRag(state: ProcessingState): boolean {
  return retrievalSkipReason(state) === null;
}

export function matchingReplyContextItem(
  chain: Array<{ rawMessageId: string; depth: number }>,
  hint: { contextRawMessageId?: string | null; replyDepth?: number | null },
): { rawMessageId: string; depth: number } | null {
  if (!hint.contextRawMessageId || hint.replyDepth == null) {
    return null;
  }
  return (
    chain.find(
      (item) =>
        item.rawMessageId === hint.contextRawMessageId &&
        item.depth === hint.replyDepth,
    ) ?? null
  );
}

export function shouldWaitForMissingReplyParent(
  replyParentStatus: 'none' | 'resolved' | 'missing' | 'skipped',
  claims: ResolvedClaim[],
): boolean {
  return replyParentStatus === 'missing' && isIncompleteCurrentParse(claims);
}

export function isIncompleteCurrentParse(claims: ResolvedClaim[]): boolean {
  if (claims.length === 0) {
    return true;
  }
  return claims.some(isIncompleteResolvedClaim);
}

/** A claim that names no action or would not become a Signal. */
function isIncompleteResolvedClaim(claim: ResolvedClaim): boolean {
  return claim.action === ThreatAction.UNKNOWN || !shouldPersistClaim(claim);
}
