import { cosineSimilarity } from '../../ai/embeddings/embedding-vector';
import { RagQualityStatus } from '../../common/enums';
import type { LocalResolutionQuery } from '../local-resolution-core';
import type { LocationAllowlist } from '../local-experience-resolver';
import { collapseByOriginalMessage } from '../message-identity';
import { asRecord } from '../rag-snapshot-fields';
import { allowlistFromPlaceholders } from '../rag-shadow-context';
import type { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import type { VerifiedExperienceHit } from '../verified-experience-hit';
import {
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
  type RagVersionMetadata,
} from '../rag.constants';
import { canonicalizeDatasetRow } from './dataset-context';
import { datasetText } from './dataset-value';
import { stringArray } from '../snapshot-record';
import { DEFAULT_SOURCE_WEIGHT } from '../../processing/claims/claim-confidence';
import {
  LabeledDatasetRowSchema,
  type LabeledDatasetRow,
} from './labeled-dataset';
import {
  RUNTIME_EMOJI_SCOPE_MODE,
  emojiScopeMatches,
  type EmojiScopeMode,
} from '../source-emoji-scope';

/**
 * Live inputs the offline dataset does not store. The eval uses these fixed
 * values; the report lists them so parity is read with that in mind.
 */
export const EVAL_INPUT_LIMITATIONS = [
  'deterministicHints=[] (not stored in the dataset)',
  'mentionedModels=[] (not stored in the dataset)',
  `sourceWeight=${DEFAULT_SOURCE_WEIGHT} (default source weight)`,
  'currentRawMessageId=null (as in embed)',
] as const;

export interface EvalCorpusRecord {
  id: string;
  clusterId: string;
  embedding: number[];
  payload: LabeledDatasetRow;
}

/**
 * The live LocalResolutionQuery for a dataset row: the canonical context the
 * row was embedded with, its region allowlists and mention counts. The row
 * is read through the dataset row schema, so a record built elsewhere (a
 * parity spec) is validated here.
 */
export function localResolutionQueryFromDatasetRow(
  input: Record<string, unknown>,
  canonicalizer: RagTextCanonicalizer,
): { query: LocalResolutionQuery; contextMatchesEmbedding: boolean } {
  const row = LabeledDatasetRowSchema.parse(input);
  const { context, sourceNamespace } = canonicalizeDatasetRow(
    row,
    canonicalizer,
  );
  // The corpus was embedded from the stored canonical fields, so the query
  // uses them too; the fresh canonicalization only supplies emojiPresent
  // (not stored) and the drift check.
  const storedRepresentation = row.contextRepresentation ?? null;
  const placeholders = row.locationPlaceholders ?? context.locationPlaceholders;
  const storedTokens = row.sourceEmojiTokens ?? context.sourceEmojiTokens;
  const hasMentions = row.locationMentions !== undefined;
  const mentions = (row.locationMentions ?? []).map(asRecord);
  const allowlist = allowlistOf(row, placeholders);
  const query: LocalResolutionQuery = {
    contextRepresentation:
      storedRepresentation ?? context.contextRepresentation,
    locationPlaceholders: placeholders,
    allowlist,
    unresolvedMentionCount: mentions.filter(
      (mention) =>
        typeof mention.resolvedRegionId !== 'string' ||
        mention.resolvedRegionId === '',
    ).length,
    // Live counts the extracted mentions. Rows without stored mentions fall
    // back to the placeholders (or the default region).
    locationMentionCount: hasMentions
      ? mentions.length
      : Object.keys(placeholders).length || (allowlist.defaultRegionId ? 1 : 0),
    currentMessageText: row.text ?? row.normalizedText ?? '',
    currentRawMessageId: null,
    deterministicHints: [],
    mentionedModels: [],
    sourceWeight: DEFAULT_SOURCE_WEIGHT,
    sourceNamespace:
      'sourceNamespace' in row
        ? (row.sourceNamespace ?? null)
        : sourceNamespace,
    sourceEmojiTokens: storedTokens,
    sourceEmojiSignature:
      row.sourceEmojiSignature ?? context.sourceEmojiSignature,
    sourceEmojiScopeRequired: context.emojiPresent || storedTokens.length > 0,
  };
  return {
    query,
    contextMatchesEmbedding:
      storedRepresentation === context.contextRepresentation,
  };
}

/**
 * Offline counterpart of RagExperienceQueryRepository.searchVerifiedExperience
 * over the reviewed VERIFIED corpus: the same source-emoji prefilter, the same
 * original-message collapse and the same best-first candidate window (the
 * core then drops integrity failures and keeps Top-K valid). The golden row's
 * own cluster is excluded as well, so a holdout never finds its near
 * duplicates.
 */
export function searchVerifiedInMemory(input: {
  corpus: EvalCorpusRecord[];
  embedding: number[];
  excludeClusterId: string;
  /** The gate's candidate window (`RagGateConfig.candidateLimit`), not topK. */
  candidateLimit: number;
  sourceEmojiScopeRequired: boolean;
  sourceNamespace: string | null;
  sourceEmojiSignature: string;
  sourceEmojiTokens?: readonly string[];
  /** Diagnostic override for the what-if eval; runtime is EXACT_SIGNATURE. */
  emojiScope?: EmojiScopeMode;
}): VerifiedExperienceHit[] {
  const scoped = emojiScopedCorpus(input);
  const collapsed = collapseByOriginalMessage(
    scoped.map((row) => ({
      ...row,
      rawMessageId: row.payload.externalMessageId ?? row.id,
      originalSourceId: row.payload.sourceId ?? null,
      originalExternalMessageId: row.payload.externalMessageId ?? null,
      datasetCreatedAt: datasetText(row.payload.datasetCreatedAt),
      updatedAt: datasetText(row.payload.updatedAt),
    })),
  );
  return collapsed
    .filter((row) => row.clusterId !== input.excludeClusterId)
    .map((row) => ({
      experienceId: row.id,
      score: cosineSimilarity(input.embedding, row.embedding),
      claimSkeleton: row.payload.claimSkeleton,
      locationPlaceholders: row.payload.locationPlaceholders,
      resolvedClaims: row.payload.resolvedClaims,
      processingPath: 'DETERMINISTIC',
      messageDecision: row.payload.messageDecision ?? null,
      messageClass: row.payload.messageClass ?? null,
      versions: datasetRowVersionMetadata(row.payload),
      provenance: {
        messageUnderstandingRunId: row.id,
        rawMessageId: row.payload.externalMessageId ?? row.id,
        sourceId: datasetText(row.payload.sourceId),
        storageSourceId: undefined,
        originalExternalMessageId: datasetText(row.payload.externalMessageId),
        qualityStatus: RagQualityStatus.VERIFIED,
        sourceNamespace: row.payload.sourceNamespace ?? null,
        sourceEmojiTokens: row.payload.sourceEmojiTokens ?? [],
        sourceEmojiSignature: row.payload.sourceEmojiSignature ?? null,
      },
    }))
    .sort((left, right) => right.score - left.score)
    .slice(0, input.candidateLimit);
}

/**
 * Version metadata a dataset row gets when the dataset import stores it: the
 * embedding fields of the row and the skeleton/schema versions import stamps.
 * A missing row field stays missing, so the integrity filter reports it.
 */
function datasetRowVersionMetadata(row: LabeledDatasetRow): RagVersionMetadata {
  return {
    embeddingModel: row.embeddingModel,
    embeddingDimensions: row.embeddingDimensions,
    embeddingVersion: row.embeddingRevision,
    canonicalizerVersion: row.canonicalizerVersion,
    contextRepresentationVersion: row.contextRepresentationVersion,
    skeletonVersion: RAG_SKELETON_VERSION,
    schemaVersion: RAG_SCHEMA_VERSION,
  };
}

/** The corpus an emoji query may retrieve from (the SQL prefilter). */
export function emojiScopedCorpus(input: {
  corpus: EvalCorpusRecord[];
  sourceEmojiScopeRequired: boolean;
  sourceNamespace: string | null;
  sourceEmojiSignature: string;
  sourceEmojiTokens?: readonly string[];
  emojiScope?: EmojiScopeMode;
}): EvalCorpusRecord[] {
  if (!input.sourceEmojiScopeRequired) {
    return input.corpus;
  }
  const mode = input.emojiScope ?? RUNTIME_EMOJI_SCOPE_MODE;
  const query = {
    sourceNamespace: input.sourceNamespace,
    sourceEmojiSignature: input.sourceEmojiSignature,
    sourceEmojiTokens: input.sourceEmojiTokens,
  };
  return input.corpus.filter((row) =>
    emojiScopeMatches(mode, query, {
      sourceNamespace: row.payload.sourceNamespace ?? null,
      sourceEmojiSignature: row.payload.sourceEmojiSignature ?? null,
      sourceEmojiTokens: row.payload.sourceEmojiTokens ?? [],
    }),
  );
}

function allowlistOf(
  row: LabeledDatasetRow,
  placeholders: LocalResolutionQuery['locationPlaceholders'],
): LocationAllowlist {
  const stored = row.locationAllowlists ?? {};
  const defaultRegionId =
    typeof stored.defaultRegionId === 'string'
      ? stored.defaultRegionId
      : (row.defaultRegionId ?? null);
  if (!Array.isArray(stored.currentRegionIds)) {
    return allowlistFromPlaceholders(placeholders, defaultRegionId);
  }
  const replyItems = Array.isArray(stored.replyItems) ? stored.replyItems : [];
  return {
    currentRegionIds: new Set(stringArray(stored.currentRegionIds)),
    replyItems: replyItems.map((item) => {
      const record = asRecord(item);
      return {
        rawMessageId: datasetText(record.rawMessageId),
        depth: Number(record.depth ?? 1),
        regionIds: new Set(stringArray(record.regionIds)),
      };
    }),
    defaultRegionId,
  };
}
