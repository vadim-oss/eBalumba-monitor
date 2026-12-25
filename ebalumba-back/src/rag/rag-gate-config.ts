import { createHash } from 'crypto';
import type { AppConfig } from '../common/config/app-config.service';
import { stableSerialize } from '../common/logging/stable-serialize';
import {
  RAG_EVALUATOR_VERSION,
  RAG_INTEGRITY_MAX_CANDIDATES,
  RAG_INTEGRITY_OVERFETCH_FACTOR,
} from './rag.constants';

export interface RagGateConfig {
  similarityThreshold: number;
  minVerifiedNeighbors: number;
  minSkeletonAgreement: number;
  topK: number;
  /** Neighbours retrieved before integrity filtering; always >= topK. */
  candidateLimit: number;
  ignoreSimilarityThreshold: number;
  ignoreMinVerifiedNeighbors: number;
  ignoreMinClassAgreement: number;
  evaluatorVersion: string;
}

/**
 * The one candidate window live, shadow and offline eval retrieve, so that
 * after integrity filtering Top-K valid neighbours remain. Never below topK,
 * even when topK itself exceeds the cap.
 */
export function ragCandidateLimit(topK: number): number {
  return Math.max(
    topK,
    Math.min(
      topK * RAG_INTEGRITY_OVERFETCH_FACTOR,
      RAG_INTEGRITY_MAX_CANDIDATES,
    ),
  );
}

export function ragGateConfigFrom(input: {
  similarityThreshold: number;
  minVerifiedNeighbors: number;
  minSkeletonAgreement: number;
  topK: number;
  ignoreSimilarityThreshold?: number;
  ignoreMinVerifiedNeighbors?: number;
  ignoreMinClassAgreement?: number;
}): RagGateConfig {
  return {
    similarityThreshold: input.similarityThreshold,
    minVerifiedNeighbors: input.minVerifiedNeighbors,
    minSkeletonAgreement: input.minSkeletonAgreement,
    topK: input.topK,
    candidateLimit: ragCandidateLimit(input.topK),
    ignoreSimilarityThreshold:
      input.ignoreSimilarityThreshold ?? input.similarityThreshold,
    ignoreMinVerifiedNeighbors:
      input.ignoreMinVerifiedNeighbors ?? input.minVerifiedNeighbors,
    ignoreMinClassAgreement:
      input.ignoreMinClassAgreement ?? input.minSkeletonAgreement,
    evaluatorVersion: RAG_EVALUATOR_VERSION,
  };
}

/**
 * The gate config of the running app, built in one place for live resolution,
 * shadow evaluation and the evaluators. Its hash is stored on every shadow
 * evaluation, so results produced under different settings are never
 * compared with each other.
 */
export function ragGateConfigFromApp(
  app: Pick<AppConfig, 'rag'>,
): RagGateConfig {
  return ragGateConfigFrom({
    similarityThreshold: app.rag.vectorAutoResolveThreshold(),
    minVerifiedNeighbors: app.rag.minVerifiedNeighbors(),
    minSkeletonAgreement: app.rag.minSkeletonAgreement(),
    topK: app.rag.topK(),
    ignoreSimilarityThreshold: app.rag.vectorAutoIgnoreThreshold(),
    ignoreMinVerifiedNeighbors: app.rag.autoIgnoreMinVerifiedNeighbors(),
    ignoreMinClassAgreement: app.rag.autoIgnoreMinClassAgreement(),
  });
}

export function ragGateConfigHash(config: RagGateConfig): string {
  return createHash('sha256').update(stableSerialize(config)).digest('hex');
}
