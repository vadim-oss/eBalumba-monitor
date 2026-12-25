import { Injectable } from '@nestjs/common';
import { assignMessageSemantics } from '../semantic/assign-message-semantics';
import type { ProcessingState } from '../state/processing-state';
import { PipelineNodeBase } from './pipeline-node';

/**
 * Resolves the source namespace and its symbol mentions (source emoji) and
 * builds the semantic text the later nodes read.
 */
@Injectable()
export class MessageSemanticsNode extends PipelineNodeBase {
  readonly name = 'semantics';

  async execute(state: ProcessingState): Promise<ProcessingState> {
    assignMessageSemantics(state, {
      payload: state.message.raw.rawPayload,
      externalId: state.message.source?.externalId ?? null,
    });
    return state;
  }
}
