import { createHash } from 'crypto';
import type { DeepPartial } from 'typeorm';
import { CLAIM_LINKING_SCHEMA_VERSION } from '../../ai/schemas/claim-linking.schema';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  MessageClass,
  MessageDecision,
  ProcessingPath,
  ProcessingStatus,
  RagDatasetQuality,
  RagQualityStatus,
  UnderstandingRunStatus,
  isMessageClass,
  isMessageDecision,
} from '../../common/enums';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { PROCESSING_PIPELINE_VERSION } from '../../processing/pipeline-version';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from '../claim-skeleton';
import {
  RAG_DATASET_SPLIT_GOLDEN,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from '../rag.constants';
import type {
  RagDatasetIdentity,
  RagExperienceInsert,
} from '../rag-experience.write.repository';
import { isVerifiedImportRow } from '../dataset/dataset-integrity-gate';
import { datasetText, stringOrNull } from '../dataset/dataset-value';
import { stringArray } from '../snapshot-record';
import type { LabeledDatasetManifest } from '../dataset/labeled-dataset';

/** Where a dataset row came from: its original channel and message id. */
export interface DatasetRowOrigin {
  originalSourceId: string;
  originalExternalMessageId: string;
}

export interface MessageLevelLabel {
  messageDecision: MessageDecision | null;
  messageClass: MessageClass | null;
}

/** Per-row values the quality sync applies to an imported experience. */
export interface DatasetQualityUpdate extends MessageLevelLabel {
  id: string;
  qualityStatus: RagQualityStatus;
  datasetSplit: string | null;
  decisionConfidence: number | null;
}

export function datasetRowOrigin(
  row: Record<string, unknown>,
): DatasetRowOrigin {
  return {
    originalSourceId: datasetText(row.sourceId, 'dataset'),
    originalExternalMessageId: datasetText(
      row.externalMessageId,
      String(row.id),
    ),
  };
}

export function importSplit(row: Record<string, unknown>): string | null {
  if (
    row.quality === RagDatasetQuality.GOLDEN_HOLDOUT ||
    datasetText(row.split) === RAG_DATASET_SPLIT_GOLDEN
  ) {
    return RAG_DATASET_SPLIT_GOLDEN;
  }
  const split = datasetText(row.split);
  return split || null;
}

export function importQuality(
  row: Record<string, unknown>,
  reviewed: boolean,
): RagQualityStatus {
  if (isVerifiedImportRow(row, reviewed)) {
    return RagQualityStatus.VERIFIED;
  }
  return RagQualityStatus.CANDIDATE;
}

export function messageLevelOf(
  row: Record<string, unknown>,
): MessageLevelLabel {
  return {
    messageDecision: isMessageDecision(row.messageDecision)
      ? row.messageDecision
      : null,
    messageClass: isMessageClass(row.messageClass) ? row.messageClass : null,
  };
}

export function decisionConfidenceOf(
  row: Record<string, unknown>,
): number | null {
  return typeof row.decisionConfidence === 'number'
    ? row.decisionConfidence
    : null;
}

export function rawMessageFields(
  row: Record<string, unknown>,
  manifest: LabeledDatasetManifest,
  origin: DatasetRowOrigin,
  sourceId: string,
): DeepPartial<RawMessage> {
  return {
    sourceId,
    externalMessageId: origin.originalExternalMessageId,
    replyToExternalMessageId: stringOrNull(row.replyToExternalMessageId),
    text: datasetText(row.text),
    normalizedText: datasetText(row.normalizedText ?? row.text),
    textHash: datasetText(row.textHash),
    publishedAt: parsePublishedAt(row.publishedAt),
    receivedAt: new Date(),
    processingStatus: ProcessingStatus.PROCESSED,
    rawPayload: {
      ...origin,
      datasetVersion: manifest.datasetVersion,
      sourceDumpHash: manifest.sourceDumpHash,
      datasetRowId: String(row.id),
    },
  };
}

export function understandingRunFields(
  row: Record<string, unknown>,
  manifest: LabeledDatasetManifest,
  origin: DatasetRowOrigin,
  rawMessageId: string,
): DeepPartial<MessageUnderstandingRun> {
  return {
    rawMessageId,
    status: UnderstandingRunStatus.COMPLETED,
    processingPath: ProcessingPath.DETERMINISTIC,
    pipelineVersion: PROCESSING_PIPELINE_VERSION,
    schemaVersion: CLAIM_LINKING_SCHEMA_VERSION,
    currentMessageSnapshot: {
      text: row.text,
      normalizedText: row.normalizedText,
      sourceId: origin.originalSourceId,
      ...origin,
      datasetVersion: manifest.datasetVersion,
      sourceDumpHash: manifest.sourceDumpHash,
      datasetRowId: String(row.id),
      defaultRegionId: stringOrNull(row.defaultRegionId),
    },
    resolvedClaims: row.resolvedClaims ?? [],
    // Explicit label only; without one the run keeps the entity defaults
    // (UNRESOLVED/UNCERTAIN), which never feed negative auto-ignore.
    ...(isMessageDecision(row.messageDecision)
      ? { messageDecision: row.messageDecision }
      : {}),
    ...(isMessageClass(row.messageClass)
      ? { messageClass: row.messageClass }
      : {}),
    ...(typeof row.decisionConfidence === 'number'
      ? { decisionConfidence: row.decisionConfidence }
      : {}),
  };
}

export function candidateExperienceInput(
  row: Record<string, unknown>,
  manifest: LabeledDatasetManifest,
  origin: DatasetRowOrigin,
  ids: { runId: string; rawMessageId: string; sourceId: string },
): RagExperienceInsert {
  return {
    messageUnderstandingRunId: ids.runId,
    rawMessageId: ids.rawMessageId,
    sourceId: ids.sourceId,
    ...origin,
    datasetCreatedAt: parseDatasetCreatedAt(manifest.createdAt),
    ...candidateTextFields(row),
    embedding: row.embedding as number[],
    locationPlaceholders: (row.locationPlaceholders ??
      {}) as LocationPlaceholderMapping,
    claimSkeleton: (row.claimSkeleton ?? []) as ClaimSkeletonItem[],
    resolvedClaims: (row.resolvedClaims ?? []) as ResolvedClaim[],
    replyContextMetadata: row.replyContextMetadata ?? null,
    processingPath: ProcessingPath.DETERMINISTIC,
    ...candidateEmbeddingFields(row),
    sourceNamespace: stringOrNull(row.sourceNamespace),
    sourceEmojiTokens: stringArray(row.sourceEmojiTokens),
    sourceEmojiSignature: stringOrNull(row.sourceEmojiSignature),
    skeletonVersion: RAG_SKELETON_VERSION,
    pipelineVersion: PROCESSING_PIPELINE_VERSION,
    schemaVersion: RAG_SCHEMA_VERSION,
    ...messageLevelOf(row),
  };
}

export function datasetIdentityOf(
  row: Record<string, unknown>,
  manifest: LabeledDatasetManifest,
  origin: DatasetRowOrigin,
  datasetSplit: string | null,
): RagDatasetIdentity {
  return {
    datasetVersion: manifest.datasetVersion,
    sourceDumpHash: manifest.sourceDumpHash,
    datasetRowId: String(row.id),
    datasetSplit,
    clusterId: stringOrNull(row.clusterId),
    ...origin,
    datasetCreatedAt: parseDatasetCreatedAt(manifest.createdAt),
  };
}

function candidateTextFields(row: Record<string, unknown>) {
  return {
    normalizedText: datasetText(row.normalizedText),
    canonicalText: datasetText(row.canonicalText ?? row.normalizedText),
    contextRepresentation: datasetText(
      row.contextRepresentation ?? row.canonicalText ?? row.normalizedText,
    ),
    contextRepresentationVersion: String(row.contextRepresentationVersion),
    contextHash: createHash('sha256')
      .update(
        datasetText(
          row.contextRepresentation ?? row.canonicalText,
          String(row.id),
        ),
      )
      .digest('hex'),
  };
}

function candidateEmbeddingFields(row: Record<string, unknown>) {
  return {
    embeddingProvider: datasetText(row.embeddingProvider, 'local-transformers'),
    embeddingModel: String(row.embeddingModel),
    embeddingDimensions: Number(row.embeddingDimensions),
    embeddingVersion: String(row.embeddingRevision),
    canonicalizerVersion: String(row.canonicalizerVersion),
  };
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value;
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) {
      return parsed;
    }
  }
  return null;
}

function parseDatasetCreatedAt(value: unknown): Date | null {
  return parseDate(value);
}

function parsePublishedAt(value: unknown): Date {
  return parseDate(value) ?? new Date();
}
