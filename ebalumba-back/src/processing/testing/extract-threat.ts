import type { CompiledThreatDetectionSnapshot } from '../../threat/detection/threat-detection-rule-compiler';
import { getActiveThreatDetectionSnapshot } from '../../threat/detection/threat-detection-snapshot.store';
import {
  extractThreatMentions,
  summarizeThreatMentions,
  type DeterministicExtraction,
} from '../dictionaries/threat-keywords';

/** The message-level threat reading of one text, as the extract node derives it. */
export function extractThreatDeterministically(
  normalizedText: string,
  snapshot: CompiledThreatDetectionSnapshot = getActiveThreatDetectionSnapshot(),
): DeterministicExtraction | null {
  return summarizeThreatMentions(
    extractThreatMentions(normalizedText, snapshot),
  );
}
