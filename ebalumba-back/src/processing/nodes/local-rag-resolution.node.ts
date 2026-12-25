import { Injectable, Logger } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { AppConfig } from '../../common/config/app-config.service';
import {
  MessageDecision,
  RagShadowGateDecision,
  ResolutionMethod,
  isRagAcceptedActionable,
} from '../../common/enums';
import { RagLocalResolutionService } from '../../rag/rag-local-resolution.service';
import { serializeError } from '../../common/logging/error-serialize';
import { retrievalSkipReason } from '../claims/reply-context-routing';
import { PipelineNodeBase } from './pipeline-node';

@Injectable()
export class LocalRagResolutionNode extends PipelineNodeBase {
  readonly name = 'localRag';
  private readonly logger = new Logger(LocalRagResolutionNode.name);

  constructor(
    private readonly resolver: RagLocalResolutionService,
    private readonly appConfig: AppConfig,
  ) {
    super();
  }

  skipReason(state: ProcessingState): string | null {
    return retrievalSkipReason(state);
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const query = this.resolver.queryFromState(state);
    state.normalization.sourceEmojiTokens = query.sourceEmojiTokens ?? [];
    if (!this.appConfig.rag.autoResolveEnabled()) {
      this.logger.log(
        JSON.stringify({
          event: 'local_rag_skipped',
          reason: 'auto_resolve_disabled',
          rawMessageId: state.message.raw.id,
        }),
      );
      return state;
    }
    try {
      const resolved = await this.resolver.resolveFromState(state);
      this.applyMetadata(state, resolved);
      if (
        isRagAcceptedActionable(resolved.decision) &&
        resolved.claims.length > 0
      ) {
        state.claims.resolved = resolved.claims.map((claim, index) => ({
          ...claim,
          index,
        }));
        state.claims.needLlm = false;
        state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
        state.decision.messageDecision = MessageDecision.ACTIONABLE;
        state.decision.messageClass =
          resolved.messageClass ?? state.decision.messageClass;
        state.decision.confidence = 1;
        return state;
      }
      if (resolved.decision === RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE) {
        state.claims.resolved = [];
        state.claims.needLlm = false;
        state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
        state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
        state.decision.messageClass =
          resolved.messageClass ?? state.decision.messageClass;
        state.decision.confidence = 1;
        return state;
      }
      this.logger.log(
        JSON.stringify({
          event: 'local_rag_rejected',
          decision: resolved.decision,
          reasons: resolved.reasons,
          rawMessageId: state.message.raw.id,
        }),
      );
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'local_rag_unavailable',
          rawMessageId: state.message.raw.id,
          error: serializeError(error),
        }),
      );
    }
    return state;
  }

  private applyMetadata(
    state: ProcessingState,
    resolved: {
      decision: RagShadowGateDecision;
      reasons: string[];
      corpusRevision: number | null;
      evaluatorVersion: string;
      gateConfigHash: string;
      neighbors: Array<{ experienceId: string; score: number }>;
      durationMs: number;
    },
  ): void {
    state.rag.decision = resolved.decision;
    state.rag.reasons = resolved.reasons;
    state.rag.corpusRevision = resolved.corpusRevision;
    state.rag.evaluatorVersion = resolved.evaluatorVersion;
    state.rag.gateConfigHash = resolved.gateConfigHash;
    state.rag.neighbors = resolved.neighbors.map((item) => ({
      experienceId: item.experienceId,
      score: item.score,
    }));
    state.rag.durationMs = resolved.durationMs;
  }
}
