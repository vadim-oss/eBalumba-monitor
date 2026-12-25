import { Injectable } from '@nestjs/common';
import { MessageStructureMatchingService } from '../contracts/message-structure-matching.service';
import type { ProcessingState } from '../state/processing-state';
import { PipelineNodeBase } from './pipeline-node';

/**
 * Parses the message with the structure contracts bound to its source. A
 * validated contract lets `linkClaims` finalize the message without RAG or
 * the LLM.
 */
@Injectable()
export class MatchContractNode extends PipelineNodeBase {
  readonly name = 'matchContract';

  constructor(
    private readonly structureMatching: MessageStructureMatchingService,
  ) {
    super();
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    await this.structureMatching.match(state, state.message.source);
    return state;
  }
}
