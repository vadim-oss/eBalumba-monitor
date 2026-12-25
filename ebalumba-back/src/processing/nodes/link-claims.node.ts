import { Injectable } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import {
  linkClaimsDeterministically,
  type LinkClaimsResult,
} from '../claims/link-claims';
import {
  contextResolutionRequired,
  REPLY_CONTEXT_LLM_REASON,
} from '../claims/reply-context-routing';
import {
  contractNonActionable,
  evaluateDeterministicFinalization,
} from '../contracts/trusted-input-contract';
import {
  AMBIGUITY_AGENT_CLAIMS_REASON,
  DETERMINISTIC_CLAIMS_REASON,
  evaluateDeterministicClaimGate,
} from '../claims/deterministic-claim-gate';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { messageHasReplyReference } from '../claims/reply-context-reference';
import { AppConfig } from '../../common/config/app-config.service';
import { MessageDecision, ResolutionMethod } from '../../common/enums';
import { PipelineNodeBase } from './pipeline-node';

/**
 * Links threat and location mentions into claim hints, then finalizes the
 * message when it can be decided without RAG or the LLM: first a validated
 * trusted contract (RULE), then the deterministic claim gate for free text
 * (DETERMINISTIC). A finalized message sets `deterministicFinalizationEligible`,
 * which makes Local RAG and the claim-linking LLM skip it. With AI enabled, a
 * message the gate rejects only for a top-tier tie keeps its claims with
 * `AMBIGUITY_AGENT_CLAIMS_REASON` and goes to the ambiguity agent instead.
 */
@Injectable()
export class LinkClaimsNode extends PipelineNodeBase {
  readonly name = 'linkClaims';

  constructor(private readonly appConfig: AppConfig) {
    super();
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const result = linkClaimsDeterministically({
      text: state.normalization.text,
      threatMentions: state.extraction.threatMentions,
      locationMentions: state.extraction.locationMentions,
      defaultLocation: state.location.defaultClaimLocation,
      countryLocation: state.location.countryClaimLocation,
      usedDefaultRegion: state.location.usedDefaultRegion,
      infoWindow: state.extraction.infoWindow,
    });
    state.claims.hints = result.claims;
    const finalization = evaluateDeterministicFinalization(state);
    state.decision.deterministicFinalizationEligible = finalization.eligible;
    state.decision.deterministicFinalizationReason = finalization.reason;
    const nonActionable = finalization.eligible
      ? contractNonActionable(state)
      : null;
    if (nonActionable) {
      // Official alert relay: the official layer already shows this state.
      state.claims.resolved = [];
      state.claims.needLlm = false;
      state.claims.linkReason = finalization.reason;
      state.decision.resolutionMethod = ResolutionMethod.RULE;
      state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
      state.decision.messageClass = nonActionable.messageClass;
      state.decision.confidence = 1;
      return state;
    }
    if (finalization.eligible) {
      state.claims.resolved = state.contract.claims.map((claim, index) => ({
        ...claim,
        index,
      }));
      state.claims.needLlm = false;
      state.claims.linkReason = finalization.reason;
      state.decision.resolutionMethod = ResolutionMethod.RULE;
      return state;
    }
    if (this.finalizeFromHints(state, result)) {
      return state;
    }
    state.claims.resolved = [];
    state.claims.needLlm = true;
    if (contextResolutionRequired(state)) {
      state.claims.linkReason = REPLY_CONTEXT_LLM_REASON;
      return state;
    }
    state.claims.linkReason = finalization.reason || result.reason;
    return state;
  }

  private finalizeFromHints(
    state: ProcessingState,
    linking: LinkClaimsResult,
  ): boolean {
    const gate = evaluateDeterministicClaimGate({
      enabled: this.appConfig.processing.deterministicFinalizeEnabled(),
      hints: linking.claims,
      linkingNeedsLlm: linking.needsLlm,
      locationMentions: state.extraction.locationMentions,
      ambiguousLocationCount: state.location.ambiguousHits.length,
      ambiguousPhrases: state.location.ambiguousHits.map(
        (hit) => hit.normalizedPhrase,
      ),
      contractMatched: state.contract.matched,
      contractValidated: state.contract.validated,
      isReply:
        Boolean(state.message.raw.replyToExternalMessageId) ||
        contextResolutionRequired(state),
      hasReplyReference: messageHasReplyReference(state.normalization.text),
    });
    if (!gate.finalized) {
      state.claims.gateRejection = gate.rejection;
      if (gate.ambiguity && this.appConfig.ai.enabled()) {
        this.awaitAmbiguityAgent(state, gate.ambiguity.claims);
        return true;
      }
      return false;
    }
    state.claims.gateRejection = null;
    state.claims.resolved = gate.claims;
    state.claims.needLlm = false;
    state.claims.linkReason = DETERMINISTIC_CLAIMS_REASON;
    state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
    state.decision.deterministicFinalizationEligible = true;
    state.decision.deterministicFinalizationReason =
      DETERMINISTIC_CLAIMS_REASON;
    return true;
  }

  /**
   * A top-tier tie was the gate's only objection: keep the deterministic
   * claims (the tied mentions without a place) for the ambiguity agent, which
   * the graph runs next instead of Local RAG and the claim-linking LLM. The
   * message is not finalized; the gate rejection stays recorded.
   */
  private awaitAmbiguityAgent(
    state: ProcessingState,
    claims: ResolvedClaim[],
  ): void {
    state.claims.resolved = claims;
    state.claims.needLlm = false;
    state.claims.linkReason = AMBIGUITY_AGENT_CLAIMS_REASON;
    state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
  }
}
