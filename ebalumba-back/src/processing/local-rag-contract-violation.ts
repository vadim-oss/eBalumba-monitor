import type { ProcessingState } from './state/processing-state';

export class LocalRagContractViolation extends Error {
  readonly reasons: string[];
  readonly processingState: ProcessingState;

  constructor(processingState: ProcessingState, reasons: string[]) {
    super('LOCAL_RAG_CONTRACT_VIOLATION');
    this.name = 'LocalRagContractViolation';
    this.reasons = reasons;
    this.processingState = processingState;
  }
}
