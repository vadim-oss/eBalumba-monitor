import { Injectable } from '@nestjs/common';
import { applyContractAuditToRawMessage } from '../contracts/trusted-input-contract';
import type { ProcessingState } from '../state/processing-state';
import { PipelineNodeBase } from './pipeline-node';

/**
 * Stamps the contract match and the finalization verdict on the in-memory raw
 * message, where they are persisted with it.
 */
@Injectable()
export class AuditContractNode extends PipelineNodeBase {
  readonly name = 'auditContract';

  async execute(state: ProcessingState): Promise<ProcessingState> {
    applyContractAuditToRawMessage(state.message.raw, state);
    return state;
  }
}
