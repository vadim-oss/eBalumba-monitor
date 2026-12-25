import { Injectable } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { MessageDecision } from '../../common/enums';
import { decidedByLocalRagReason } from '../claims/local-rag-decision';
import {
  isCompleteDeterministicActionable,
  messageClassFromClaims,
} from '../claims/message-triage';
import { PipelineNodeBase } from './pipeline-node';

/**
 * Decides a still undecided message as ACTIONABLE when its claims were
 * completed without RAG or the LLM.
 */
@Injectable()
export class ClassifyThreatNode extends PipelineNodeBase {
  readonly name = 'classify';

  skipReason(state: ProcessingState): string | null {
    if (state.decision.messageDecision !== MessageDecision.UNRESOLVED) {
      return 'message already decided';
    }
    if (state.llm.used) {
      return 'decided by the LLM';
    }
    return decidedByLocalRagReason(state);
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    if (isCompleteDeterministicActionable(state)) {
      state.decision.messageDecision = MessageDecision.ACTIONABLE;
      state.decision.messageClass = messageClassFromClaims(
        state.claims.resolved,
      );
      state.decision.confidence = 1;
    }
    return state;
  }
}
