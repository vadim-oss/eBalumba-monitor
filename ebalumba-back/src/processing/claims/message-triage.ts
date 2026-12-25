import {
  MessageClass,
  MessageDecision,
  ResolutionMethod,
  SignalKind,
  ThreatType,
  nonActionableMessageClasses,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { ProcessingState } from '../state/processing-state';
import { shouldPersistClaim } from './should-persist-claim';
import { isIncompleteCurrentParse } from './reply-context-routing';
import {
  canFinalizeDeterministically,
  contractNonActionable,
} from '../contracts/trusted-input-contract';

export const MIN_BROAD_THREAT_TYPE_CONFIDENCE = 0.6;

/**
 * Finalized without RAG or LLM: by a validated trusted contract, or by the
 * deterministic claim gate for free text.
 */
function isFinalizedDeterministically(state: ProcessingState): boolean {
  return (
    state.decision.resolutionMethod === ResolutionMethod.DETERMINISTIC ||
    canFinalizeDeterministically(state)
  );
}

export function isCompleteDeterministicActionable(
  state: ProcessingState,
): boolean {
  if (!isFinalizedDeterministically(state)) {
    return false;
  }
  if (state.claims.needLlm) {
    return false;
  }
  if (state.claims.resolved.length === 0) {
    return false;
  }
  if (isIncompleteCurrentParse(state.claims.resolved)) {
    return false;
  }
  return state.claims.resolved.every((claim) => shouldPersistClaim(claim));
}

/** A trusted contract finalized the message as non-actionable (relay). */
function isDeterministicNonActionable(state: ProcessingState): boolean {
  return (
    canFinalizeDeterministically(state) && contractNonActionable(state) != null
  );
}

export function needsMessageUnderstanding(state: ProcessingState): boolean {
  return (
    !isCompleteDeterministicActionable(state) &&
    !isDeterministicNonActionable(state)
  );
}

export function messageClassFromClaims(claims: ResolvedClaim[]): MessageClass {
  if (claims.some((claim) => claim.kind === SignalKind.THREAT)) {
    return MessageClass.THREAT;
  }
  if (claims.some((claim) => claim.kind === SignalKind.INFO)) {
    return MessageClass.INFO;
  }
  return MessageClass.UNCERTAIN;
}

export function shouldCreateSignals(state: ProcessingState): boolean {
  if (state.decision.messageDecision === MessageDecision.NON_ACTIONABLE) {
    return false;
  }
  if (nonActionableMessageClasses().includes(state.decision.messageClass)) {
    return false;
  }
  if (state.decision.messageDecision === MessageDecision.ACTIONABLE) {
    return (
      state.decision.messageClass === MessageClass.THREAT ||
      state.decision.messageClass === MessageClass.INFO ||
      persistableActionableClaims(state.claims.resolved).length > 0
    );
  }
  if (
    state.decision.messageDecision === MessageDecision.UNRESOLVED &&
    state.decision.messageClass === MessageClass.UNCERTAIN &&
    persistableActionableClaims(state.claims.resolved).length > 0
  ) {
    return true;
  }
  return false;
}

export function persistableActionableClaims(
  claims: ResolvedClaim[],
): ResolvedClaim[] {
  return claims.filter((claim) => {
    if (!shouldPersistClaim(claim)) {
      return false;
    }
    if (claim.kind !== SignalKind.THREAT) {
      return true;
    }
    if (!claim.threatType || claim.threatType === ThreatType.UNKNOWN) {
      return false;
    }
    if (claim.threatConfidence < MIN_BROAD_THREAT_TYPE_CONFIDENCE) {
      return false;
    }
    return true;
  });
}

export function reconcileUnderstanding(input: {
  decision: MessageDecision;
  messageClass: MessageClass;
  claims: ResolvedClaim[];
  decisionConfidence: number;
}): {
  decision: MessageDecision;
  messageClass: MessageClass;
  claims: ResolvedClaim[];
  decisionConfidence: number;
} {
  const classesWithoutClaims = [
    ...nonActionableMessageClasses(),
    MessageClass.NEWS,
    MessageClass.SITUATION_SUMMARY,
    MessageClass.OTHER,
  ];
  if (
    input.decision === MessageDecision.NON_ACTIONABLE ||
    classesWithoutClaims.includes(input.messageClass)
  ) {
    return {
      decision: MessageDecision.NON_ACTIONABLE,
      messageClass:
        input.messageClass === MessageClass.THREAT ||
        input.messageClass === MessageClass.INFO ||
        input.messageClass === MessageClass.UNCERTAIN
          ? MessageClass.OTHER
          : input.messageClass,
      claims: [],
      decisionConfidence: input.decisionConfidence,
    };
  }
  if (input.decision === MessageDecision.UNRESOLVED) {
    return {
      decision: MessageDecision.UNRESOLVED,
      messageClass: input.messageClass,
      claims: [],
      decisionConfidence: input.decisionConfidence,
    };
  }
  const persistable = persistableActionableClaims(input.claims);
  if (persistable.length === 0) {
    return {
      decision: MessageDecision.UNRESOLVED,
      messageClass: MessageClass.UNCERTAIN,
      claims: [],
      decisionConfidence: input.decisionConfidence,
    };
  }
  const fromClaims = messageClassFromClaims(persistable);
  if (
    input.messageClass === MessageClass.THREAT ||
    input.messageClass === MessageClass.INFO
  ) {
    if (input.messageClass !== fromClaims) {
      return {
        decision: MessageDecision.UNRESOLVED,
        messageClass: MessageClass.UNCERTAIN,
        claims: [],
        decisionConfidence: input.decisionConfidence,
      };
    }
  }
  return {
    decision: MessageDecision.ACTIONABLE,
    messageClass: fromClaims,
    claims: persistable,
    decisionConfidence: input.decisionConfidence,
  };
}
