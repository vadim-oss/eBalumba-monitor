import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import {
  locationSpansFromExtractionSnapshot,
  type CanonicalContext,
  type RagTextCanonicalizer,
} from './rag-text-canonicalizer';
import { asRecord, stringField } from './snapshot-record';
import { repliesFromSnapshot } from './rag-snapshot-fields';

/** The persisted parts of an understanding run that capture reads. */
export type CapturableRun = Pick<
  MessageUnderstandingRun,
  | 'currentMessageSnapshot'
  | 'extractionSnapshot'
  | 'replyContextSnapshot'
  | 'resolvedClaims'
>;

export interface RunCanonicalContext {
  /** Normalized text of the message (snapshot `normalizedText`, else `text`). */
  normalizedText: string;
  claims: ResolvedClaim[];
  context: CanonicalContext;
}

/**
 * The canonical context (placeholders, skeleton, embedded text) of a run, as
 * RAG capture stores it. Shared by capture and by the corpus bootstrap, which
 * validates a row's experience before anything is written.
 */
export function canonicalContextOfRun(
  canonicalizer: RagTextCanonicalizer,
  run: CapturableRun,
): RunCanonicalContext {
  const snapshot = asRecord(run.currentMessageSnapshot);
  const normalizedText =
    stringField(snapshot, 'normalizedText') ||
    stringField(snapshot, 'text') ||
    '';
  const claims = Array.isArray(run.resolvedClaims)
    ? (run.resolvedClaims as ResolvedClaim[])
    : [];
  const context = canonicalizer.canonicalizeContext({
    currentText: normalizedText,
    currentMentions: locationSpansFromExtractionSnapshot(
      run.extractionSnapshot,
    ),
    replies: repliesFromSnapshot(run.replyContextSnapshot),
    claims,
    sourceNamespace: stringField(snapshot, 'sourceNamespace') || null,
  });
  return { normalizedText, claims, context };
}
