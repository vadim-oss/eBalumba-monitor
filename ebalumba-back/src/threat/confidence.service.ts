import { Injectable } from '@nestjs/common';
import {
  calculateEventConfidence,
  calculateSignalConfidence,
  type SignalConfidenceInput,
} from '../common/scoring/confidence-formula';

@Injectable()
export class ConfidenceService {
  calculateSignalConfidence(input: SignalConfidenceInput): number {
    return calculateSignalConfidence(input);
  }

  calculateEventConfidence(signalConfidences: number[]): number {
    return calculateEventConfidence(signalConfidences);
  }
}
