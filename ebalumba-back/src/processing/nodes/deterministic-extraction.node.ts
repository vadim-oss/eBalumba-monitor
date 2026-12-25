import { Injectable } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import {
  extractThreatMentions,
  summarizeThreatMentions,
} from '../dictionaries/threat-keywords';
import { parseInfoWindow } from '../claims/info-window';
import { PipelineNodeBase } from './pipeline-node';

@Injectable()
export class DeterministicExtractionNode extends PipelineNodeBase {
  readonly name = 'extract';

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const mentions = extractThreatMentions(state.normalization.text);
    state.extraction.threatMentions = mentions;
    state.extraction.deterministic = summarizeThreatMentions(mentions);
    state.extraction.infoWindow = parseInfoWindow(
      state.normalization.text,
      state.message.raw.publishedAt,
    );
    return state;
  }
}
