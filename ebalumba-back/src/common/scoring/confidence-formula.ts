/**
 * Pure confidence formulas shared by the threat aggregation and the local
 * RAG claim builder.
 */

export interface SignalConfidenceInput {
  sourceWeight: number;
  locationConfidence: number;
  threatConfidence: number;
  relationConfidence?: number;
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Signal confidence: the source weight scaled by the weakest of the
 * location, threat and relation resolution confidences, clamped to [0, 1].
 */
export function calculateSignalConfidence(
  input: SignalConfidenceInput,
): number {
  const effectiveResolutionConfidence = Math.min(
    clamp(input.locationConfidence),
    clamp(input.threatConfidence),
    clamp(input.relationConfidence ?? 1),
  );
  return clamp(clamp(input.sourceWeight) * effectiveResolutionConfidence);
}

/**
 * Event confidence: noisy-or over the signal confidences, so every extra
 * signal raises the event and no single signal caps it.
 */
export function calculateEventConfidence(signalConfidences: number[]): number {
  if (signalConfidences.length === 0) {
    return 0;
  }
  const combined = signalConfidences.reduce(
    (acc, value) => acc * (1 - clamp(value)),
    1,
  );
  return clamp(1 - combined);
}
