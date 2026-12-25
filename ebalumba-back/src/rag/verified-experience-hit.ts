import type { RagVersionMetadata } from './rag.constants';

/** Where a hybrid hit stood in each ranking before reciprocal rank fusion. */
export interface HybridRanking {
  /** Reciprocal rank fusion score; orders the hits, never gates them. */
  fusedScore: number;
  vectorRank: number | null;
  lexicalRank: number | null;
  /** `pg_trgm` similarity of the canonical texts; null outside the lexical top-k. */
  lexicalSimilarity: number | null;
}

export interface VerifiedExperienceHit {
  experienceId: string;
  /**
   * Cosine similarity of the query and stored embeddings in every retrieval
   * mode; the gate thresholds compare against it.
   */
  score: number;
  /** Set by hybrid retrieval only. */
  hybrid?: HybridRanking;
  claimSkeleton: unknown;
  locationPlaceholders: unknown;
  resolvedClaims: unknown;
  processingPath: string;
  messageDecision?: string | null;
  messageClass?: string | null;
  /**
   * Representation versions of the stored experience. The integrity filter
   * requires them (COMPATIBILITY_REQUIRED); a hit without them is filtered as
   * MISSING_VERSION_METADATA.
   */
  versions?: RagVersionMetadata;
  provenance: {
    messageUnderstandingRunId: string;
    rawMessageId: string;
    sourceId: string;
    storageSourceId?: string;
    originalExternalMessageId?: string | null;
    qualityStatus: string;
    sourceNamespace?: string | null;
    sourceEmojiTokens?: string[];
    sourceEmojiSignature?: string | null;
  };
}
