import { QueryFailedError, TypeORMError } from 'typeorm';
import { EmbeddingUnavailableError } from '../ai/embeddings/embedding-vector';
import { RagShadowGateDecision } from '../common/enums';
import { emptyNeighbourIntegrity } from './neighbour-integrity-filter';
import type { LocalResolutionResult } from './rag-local-resolution.service';
import { RAG_EVALUATOR_VERSION, type RagRetrievalMode } from './rag.constants';

/** Why Local RAG retrieval was unavailable, as stored in the gate reasons. */
export type RetrievalUnavailableReason =
  'EMBEDDING_UNAVAILABLE' | 'PGVECTOR_UNAVAILABLE';

/**
 * Classifies a Local RAG retrieval failure: the embedding provider failing
 * (`EmbeddingUnavailableError`), or the database behind the corpus revision
 * and the pgvector search failing (a TypeORM query or connection error, or a
 * Node.js socket error from the driver). Anything else is a defect, not an
 * unavailable dependency, and yields `null`.
 */
export function retrievalUnavailableReason(
  error: unknown,
): RetrievalUnavailableReason | null {
  if (error instanceof EmbeddingUnavailableError) {
    return 'EMBEDDING_UNAVAILABLE';
  }
  if (
    error instanceof QueryFailedError ||
    error instanceof TypeORMError ||
    isSocketError(error)
  ) {
    return 'PGVECTOR_UNAVAILABLE';
  }
  return null;
}

function isSocketError(error: unknown): boolean {
  return (
    error instanceof Error &&
    typeof (error as NodeJS.ErrnoException).code === 'string' &&
    typeof (error as NodeJS.ErrnoException).syscall === 'string'
  );
}

/** The result of a retrieval whose embedding provider or database failed. */
export function unavailableResolutionResult(input: {
  reason: string;
  corpusRevision: number | null;
  gateConfigHash: string;
  durationMs: number;
  contextRepresentation: string;
  retrievalMode: RagRetrievalMode;
}): LocalResolutionResult {
  return {
    decision: RagShadowGateDecision.UNAVAILABLE,
    claims: [],
    reasons: [input.reason],
    neighbors: [],
    skeletonConsensus: [],
    conflictingSkeletonMargin: null,
    corpusRevision: input.corpusRevision,
    evaluatorVersion: RAG_EVALUATOR_VERSION,
    gateConfigHash: input.gateConfigHash,
    durationMs: input.durationMs,
    contextRepresentation: input.contextRepresentation,
    messageClass: null,
    messageDecision: null,
    integrity: emptyNeighbourIntegrity(),
    retrievalMode: input.retrievalMode,
  };
}
