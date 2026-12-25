import type { ProcessingState } from '../state/processing-state';
import type { LocationMentionOccurrence } from './location-mentions';

/**
 * When a location choice became available relative to Local RAG. Deterministic
 * resolution (and anything before Local RAG) is PRE_LOCAL_RAG: the live
 * resolver saw it. A selection made after Local RAG (claim linking, the
 * ambiguity agent) is POST_LOCAL_RAG: live Local RAG saw the mention as
 * ambiguous, and shadow evaluation must too.
 */
export const LocationResolutionStage = {
  PRE_LOCAL_RAG: 'PRE_LOCAL_RAG',
  POST_LOCAL_RAG: 'POST_LOCAL_RAG',
} as const;

export type LocationResolutionStage =
  (typeof LocationResolutionStage)[keyof typeof LocationResolutionStage];

/**
 * Records an accepted selection on the one current-message mention occurrence
 * it was made for, identified by its span in the current message (the only
 * provenance `state.locationMentions` holds). The selected region must be one
 * of that occurrence's candidates; the candidates stay as history and no other
 * mention is touched. Returns the updated occurrence, or null when nothing was
 * recorded (unknown span, region not a candidate, or a different region
 * already resolved).
 */
export function recordCurrentMentionSelection(
  state: ProcessingState,
  selection: {
    start: number;
    end: number;
    regionId: string;
    stage: LocationResolutionStage;
  },
): LocationMentionOccurrence | null {
  const index = state.extraction.locationMentions.findIndex(
    (mention) =>
      mention.start === selection.start && mention.end === selection.end,
  );
  const mention = state.extraction.locationMentions[index];
  if (!mention) {
    return null;
  }
  if (mention.resolvedHit) {
    // An earlier resolution stands; a conflicting choice is never recorded.
    return mention.resolvedHit.region.id === selection.regionId
      ? mention
      : null;
  }
  const candidate = mention.candidates.find(
    (hit) => hit.region.id === selection.regionId,
  );
  if (!candidate) {
    return null;
  }
  const updated: LocationMentionOccurrence = {
    ...mention,
    resolvedHit: candidate,
    resolutionStage: selection.stage,
  };
  state.extraction.locationMentions = state.extraction.locationMentions.map(
    (item, position) => (position === index ? updated : item),
  );
  return updated;
}
