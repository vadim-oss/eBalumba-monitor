import { Injectable } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { ConfidenceService } from '../../threat/confidence.service';
import { decidedByLocalRagReason } from '../claims/local-rag-decision';
import { PipelineNodeBase } from './pipeline-node';

@Injectable()
export class CalculateConfidenceNode extends PipelineNodeBase {
  readonly name = 'confidence';

  constructor(private readonly confidence: ConfidenceService) {
    super();
  }

  /** Claims accepted by Local RAG keep the confidence of the verified match. */
  skipReason(state: ProcessingState): string | null {
    return decidedByLocalRagReason(state);
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    state.claims.resolved = state.claims.resolved.map((claim) => ({
      ...claim,
      totalConfidence: this.confidence.calculateSignalConfidence({
        sourceWeight: state.message.sourceWeight,
        locationConfidence: claim.locationConfidence,
        threatConfidence: claim.threatConfidence,
        relationConfidence: claim.relationConfidence,
      }),
    }));
    return state;
  }
}
