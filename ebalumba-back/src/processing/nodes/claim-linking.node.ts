import { Injectable, Logger } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { ClaimLinker } from '../../ai/agents/claim-linker';
import { AppConfig } from '../../common/config/app-config.service';
import { serializeError } from '../../common/logging/error-serialize';
import { ResolutionMethod } from '../../common/enums';
import { decidedByLocalRagReason } from '../claims/local-rag-decision';
import { needsMessageUnderstanding } from '../claims/message-triage';
import { retrievalSkipReason } from '../claims/reply-context-routing';
import { LlmSkipReason, llmSkipReasonOf } from '../llm-skip-reason';
import { isTooOldForLlm } from '../llm-freshness';
import { PipelineNodeBase } from './pipeline-node';

@Injectable()
export class ClaimLinkingNode extends PipelineNodeBase {
  readonly name = 'llmClaimLinking';
  private readonly logger = new Logger(ClaimLinkingNode.name);

  constructor(
    private readonly agent: ClaimLinker,
    private readonly appConfig: AppConfig,
  ) {
    super();
  }

  skipReason(state: ProcessingState): string | null {
    const routedAround =
      retrievalSkipReason(state) ?? decidedByLocalRagReason(state);
    if (routedAround) {
      return routedAround;
    }
    if (!state.claims.needLlm && !needsMessageUnderstanding(state)) {
      return 'claims complete without the LLM';
    }
    return null;
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    if (!this.appConfig.ai.enabled()) {
      state.llm.skipReason ??= LlmSkipReason.AI_DISABLED;
      this.logger.log(
        JSON.stringify({
          event: 'claim_linking_agent_skipped',
          reason: 'ai_disabled',
        }),
      );
      return state;
    }
    if (
      isTooOldForLlm(state.message, this.appConfig.processing.maxMessageAgeMs())
    ) {
      state.llm.skipReason ??= LlmSkipReason.STALE;
      this.logger.log(
        JSON.stringify({
          event: 'claim_linking_agent_skipped',
          reason: LlmSkipReason.STALE,
          rawMessageId: state.message.raw.id,
        }),
      );
      return state;
    }
    try {
      state.llm.claimLinkingInvoked = true;
      const result = await this.agent.understand(state);
      state.decision.messageDecision = result.decision;
      state.decision.messageClass = result.messageClass;
      state.decision.confidence = result.decisionConfidence;
      state.decision.evidence = result.evidence;
      state.extraction.unknownMentions = result.unknownMentions;
      state.claims.resolved = result.claims.map((claim, index) => ({
        ...claim,
        index,
      }));
      state.decision.resolutionMethod = ResolutionMethod.LLM;
      state.llm.used = true;
      state.claims.needLlm = false;
    } catch (error) {
      const skipReason = llmSkipReasonOf(error);
      state.llm.skipReason ??= skipReason;
      this.logger.warn(
        JSON.stringify({
          event: 'claim_linking_agent_skipped',
          reason: 'exception',
          skipReason,
          error: serializeError(error),
        }),
      );
    }
    return state;
  }
}
