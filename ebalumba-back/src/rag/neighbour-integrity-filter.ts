import {
  validateRagExperienceIntegrity,
  type RagIntegrityFatalReason,
} from './rag-experience-integrity';
import type { RagCompatibilityFilter } from './rag.constants';
import type { VerifiedExperienceHit } from './verified-experience-hit';

/** Counts and enum reason codes only: no ids, text, claims or regions. */
export interface NeighbourIntegrityDiagnostics {
  /** Unique hits validated. */
  checked: number;
  /** Unique hits removed; a hit with several fatal reasons counts once. */
  filtered: number;
  /** Per fatal reason; a hit adds one to each of its reasons. */
  reasonCounts: Partial<Record<RagIntegrityFatalReason, number>>;
  /**
   * The retrieval returned the whole candidate window and fewer than topK
   * valid neighbours remained: more valid ones may exist beyond the window.
   */
  windowExhausted: boolean;
}

export function emptyNeighbourIntegrity(): NeighbourIntegrityDiagnostics {
  return { checked: 0, filtered: 0, reasonCounts: {}, windowExhausted: false };
}

/**
 * Removes retrieved neighbours whose stored experience fails integrity
 * validation, keeps the retrieval (score) order and returns the first `topK`
 * valid ones for consensus. `conflictCandidates` are all valid hits of the
 * candidate window (same order): only a veto may look past Top-K, and an
 * invalid or version-incompatible hit is never among them. Pure: the stored
 * rows and their quality are never changed.
 */
export function filterValidNeighbours(input: {
  hits: VerifiedExperienceHit[];
  /** How many hits the retrieval returned, before any in-memory scoping. */
  retrievedCount: number;
  topK: number;
  candidateLimit: number;
  expectedVersions: RagCompatibilityFilter;
}): {
  hits: VerifiedExperienceHit[];
  conflictCandidates: VerifiedExperienceHit[];
  integrity: NeighbourIntegrityDiagnostics;
} {
  const integrity = emptyNeighbourIntegrity();
  const verdicts = new Map<string, boolean>();
  const valid: VerifiedExperienceHit[] = [];
  for (const hit of input.hits) {
    let ok = verdicts.get(hit.experienceId);
    if (ok === undefined) {
      const result = validateRagExperienceIntegrity(
        {
          resolvedClaims: hit.resolvedClaims,
          claimSkeleton: hit.claimSkeleton,
          locationPlaceholders: hit.locationPlaceholders,
          messageDecision: hit.messageDecision,
          messageClass: hit.messageClass,
          versions: hit.versions,
        },
        {
          mode: 'COMPATIBILITY_REQUIRED',
          expectedVersions: input.expectedVersions,
        },
      );
      ok = result.validForRetrieval;
      verdicts.set(hit.experienceId, ok);
      integrity.checked += 1;
      if (!ok) {
        integrity.filtered += 1;
        for (const reason of result.fatalReasons) {
          integrity.reasonCounts[reason] =
            (integrity.reasonCounts[reason] ?? 0) + 1;
        }
      }
    }
    if (ok) {
      valid.push(hit);
    }
  }
  integrity.windowExhausted =
    input.retrievedCount >= input.candidateLimit && valid.length < input.topK;
  return {
    hits: valid.slice(0, input.topK),
    conflictCandidates: valid,
    integrity,
  };
}
