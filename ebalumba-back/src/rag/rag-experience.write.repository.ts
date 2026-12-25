import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ProcessingPath, RagQualityStatus } from '../common/enums';
import { compileNamedSql } from '../database/sql/named-sql';
import { qualifiedTable } from '../database/sql/qualified-table';
import { toPgVectorLiteral } from '../ai/embeddings/embedding-vector';
import { RagExperience } from './entities/rag-experience.entity';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';

export interface RagExperienceInsert {
  messageUnderstandingRunId: string;
  rawMessageId: string;
  sourceId: string;
  normalizedText: string;
  canonicalText: string;
  contextRepresentation: string;
  contextRepresentationVersion: string;
  contextHash: string;
  embedding: number[];
  locationPlaceholders: LocationPlaceholderMapping;
  claimSkeleton: ClaimSkeletonItem[];
  resolvedClaims: ResolvedClaim[];
  replyContextMetadata: unknown;
  processingPath: ProcessingPath;
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingVersion: string;
  canonicalizerVersion: string;
  skeletonVersion: string;
  pipelineVersion: string;
  schemaVersion: string;
  originalSourceId?: string | null;
  originalExternalMessageId?: string | null;
  sourceNamespace?: string | null;
  sourceEmojiTokens?: string[] | null;
  sourceEmojiSignature?: string | null;
  datasetCreatedAt?: Date | null;
  messageDecision?: string | null;
  messageClass?: string | null;
}

/** Ties an imported CANDIDATE row to the dataset row it came from. */
export interface RagDatasetIdentity {
  datasetVersion: string;
  sourceDumpHash: string;
  datasetRowId: string;
  datasetSplit: string | null;
  clusterId: string | null;
  originalSourceId: string | null;
  originalExternalMessageId: string | null;
  datasetCreatedAt: Date | null;
}

/** `[column, parameter name, value, SQL cast]` of one inserted column. */
type InsertColumn = readonly [string, string, unknown, string?];

/**
 * Capture side of the experience corpus: inserts CANDIDATE rows (one per
 * understanding run, idempotent) and binds imported rows to their dataset
 * identity. A row only ever enters the corpus here, and always as CANDIDATE;
 * every later quality change goes through `RagExperiencePromotionRepository`.
 */
@Injectable()
export class RagExperienceWriteRepository {
  constructor(
    @InjectRepository(RagExperience)
    private readonly experiences: Repository<RagExperience>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** A second insert for the same run returns the existing row (created: false). */
  async saveCandidateFromUnderstandingRun(
    input: RagExperienceInsert,
  ): Promise<{ id: string; created: boolean }> {
    const columns = candidateColumns(input);
    const query = compileNamedSql(
      `INSERT INTO ${qualifiedTable(this.dataSource, 'rag_experiences')} (
  ${columns.map(([column]) => column).join(',\n  ')}
)
VALUES (
  ${columns.map(([, name, , cast]) => `:${name}${cast ? `::${cast}` : ''}`).join(',\n  ')}
)
ON CONFLICT (message_understanding_run_id) DO NOTHING
RETURNING id`,
      Object.fromEntries(columns.map(([, name, value]) => [name, value])),
    );
    const rows = await this.dataSource.query<Array<{ id: string }>>(
      query.text,
      query.values,
    );
    if (rows[0]?.id) {
      return { id: rows[0].id, created: true };
    }
    const existing = await this.experiences.findOne({
      where: { messageUnderstandingRunId: input.messageUnderstandingRunId },
      select: { id: true },
    });
    if (!existing) {
      throw new Error(
        `RagExperience upsert reported conflict but row is missing for run ${input.messageUnderstandingRunId}`,
      );
    }
    return { id: existing.id, created: false };
  }

  /** The row stays CANDIDATE; promotion happens in the dataset quality sync. */
  async bindDatasetIdentity(
    id: string,
    identity: RagDatasetIdentity,
  ): Promise<void> {
    await this.experiences.update(id, {
      ...identity,
      qualityStatus: RagQualityStatus.CANDIDATE,
    });
  }
}

function candidateColumns(input: RagExperienceInsert): InsertColumn[] {
  return [...contentColumns(input), ...metadataColumns(input)];
}

/** Text, embedding and structured representation of the experience. */
function contentColumns(input: RagExperienceInsert): InsertColumn[] {
  return [
    ['message_understanding_run_id', 'runId', input.messageUnderstandingRunId],
    ['raw_message_id', 'rawMessageId', input.rawMessageId],
    ['source_id', 'sourceId', input.sourceId],
    ['normalized_text', 'normalizedText', input.normalizedText],
    ['canonical_text', 'canonicalText', input.canonicalText],
    [
      'context_representation',
      'contextRepresentation',
      input.contextRepresentation,
    ],
    [
      'context_representation_version',
      'contextRepresentationVersion',
      input.contextRepresentationVersion,
    ],
    ['context_hash', 'contextHash', input.contextHash],
    ['embedding', 'embedding', toPgVectorLiteral(input.embedding), 'vector'],
    [
      'location_placeholders',
      'locationPlaceholders',
      JSON.stringify(input.locationPlaceholders),
      'jsonb',
    ],
    [
      'claim_skeleton',
      'claimSkeleton',
      JSON.stringify(input.claimSkeleton),
      'jsonb',
    ],
    [
      'resolved_claims',
      'resolvedClaims',
      JSON.stringify(input.resolvedClaims),
      'jsonb',
    ],
    [
      'reply_context_metadata',
      'replyContextMetadata',
      input.replyContextMetadata == null
        ? null
        : JSON.stringify(input.replyContextMetadata),
      'jsonb',
    ],
  ];
}

/** Quality, versions and source provenance of the experience. */
function metadataColumns(input: RagExperienceInsert): InsertColumn[] {
  return [
    ['processing_path', 'processingPath', input.processingPath],
    ['quality_status', 'candidate', RagQualityStatus.CANDIDATE],
    ['embedding_provider', 'embeddingProvider', input.embeddingProvider],
    ['embedding_model', 'embeddingModel', input.embeddingModel],
    ['embedding_dimensions', 'embeddingDimensions', input.embeddingDimensions],
    ['embedding_version', 'embeddingVersion', input.embeddingVersion],
    [
      'canonicalizer_version',
      'canonicalizerVersion',
      input.canonicalizerVersion,
    ],
    ['skeleton_version', 'skeletonVersion', input.skeletonVersion],
    ['pipeline_version', 'pipelineVersion', input.pipelineVersion],
    ['schema_version', 'schemaVersion', input.schemaVersion],
    ['original_source_id', 'originalSourceId', input.originalSourceId ?? null],
    [
      'original_external_message_id',
      'originalExternalMessageId',
      input.originalExternalMessageId ?? null,
    ],
    ['dataset_created_at', 'datasetCreatedAt', input.datasetCreatedAt ?? null],
    ['message_decision', 'messageDecision', input.messageDecision ?? null],
    ['message_class', 'messageClass', input.messageClass ?? null],
    ['source_namespace', 'sourceNamespace', input.sourceNamespace ?? null],
    [
      'source_emoji_tokens',
      'sourceEmojiTokens',
      JSON.stringify(input.sourceEmojiTokens ?? []),
      'jsonb',
    ],
    [
      'source_emoji_signature',
      'sourceEmojiSignature',
      input.sourceEmojiSignature ?? null,
    ],
  ];
}
