import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import {
  ProcessingPath,
  RagQualityStatus,
  MessageClass,
  MessageDecision,
} from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_PROVIDER_NAMES,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_EXPERIENCES_HNSW_INDEX,
  RAG_EXPERIENCES_TRIGRAM_INDEX,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from '../rag.constants';
import type { ClaimSkeletonItem } from '../claim-skeleton';
import type { LocationPlaceholderMapping } from '../claim-skeleton';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

@Entity('rag_experiences')
// Access-method indexes TypeORM cannot describe (HNSW with vector_cosine_ops,
// GIN with gin_trgm_ops). The migrations own their DDL; `synchronize: false`
// declares them so the schema diff neither drops nor recreates them.
@Index(RAG_EXPERIENCES_HNSW_INDEX, { synchronize: false })
@Index(RAG_EXPERIENCES_TRIGRAM_INDEX, { synchronize: false })
@Unique('rag_experiences_dataset_row_uidx', [
  'datasetVersion',
  'sourceDumpHash',
  'datasetRowId',
])
export class RagExperience {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'message_understanding_run_id', type: 'uuid', unique: true })
  messageUnderstandingRunId: string;

  @ManyToOne(() => MessageUnderstandingRun, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_understanding_run_id' })
  messageUnderstandingRun: MessageUnderstandingRun;

  @Index()
  @Column({ name: 'raw_message_id', type: 'uuid' })
  rawMessageId: string;

  @ManyToOne(() => RawMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'raw_message_id' })
  rawMessage: RawMessage;

  @Index('rag_experiences_source_id_idx')
  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @Index()
  @Column({
    name: 'original_source_id',
    type: 'varchar',
    length: 256,
    nullable: true,
  })
  originalSourceId: string | null;

  @Index('rag_experiences_source_namespace_idx')
  @Column({
    name: 'source_namespace',
    type: 'varchar',
    length: 256,
    nullable: true,
  })
  sourceNamespace: string | null;

  @Column({ name: 'source_emoji_tokens', type: 'jsonb', nullable: true })
  sourceEmojiTokens: string[] | null;

  @Column({ name: 'source_emoji_signature', type: 'text', nullable: true })
  sourceEmojiSignature: string | null;

  @Index('rag_experiences_original_external_message_id_idx')
  @Column({
    name: 'original_external_message_id',
    type: 'varchar',
    length: 128,
    nullable: true,
  })
  originalExternalMessageId: string | null;

  @Column({ name: 'dataset_created_at', type: 'timestamptz', nullable: true })
  datasetCreatedAt: Date | null;

  @Column({ name: 'normalized_text', type: 'text' })
  normalizedText: string;

  @Column({ name: 'canonical_text', type: 'text', default: '' })
  canonicalText: string;

  @Column({ name: 'context_representation', type: 'text', default: '' })
  contextRepresentation: string;

  @Column({
    name: 'context_representation_version',
    type: 'varchar',
    length: 32,
    default: RAG_CONTEXT_REPRESENTATION_VERSION,
  })
  contextRepresentationVersion: string;

  @Column({ name: 'context_hash', type: 'varchar', length: 64 })
  contextHash: string;

  @Column({
    type: 'vector',
    length: DEFAULT_EMBEDDING_DIMENSIONS,
    select: false,
  })
  embedding: number[];

  @Column({ name: 'location_placeholders', type: 'jsonb' })
  locationPlaceholders: LocationPlaceholderMapping;

  @Column({ name: 'claim_skeleton', type: 'jsonb' })
  claimSkeleton: ClaimSkeletonItem[];

  @Column({ name: 'resolved_claims', type: 'jsonb' })
  resolvedClaims: ResolvedClaim[];

  @Column({ name: 'reply_context_metadata', type: 'jsonb', nullable: true })
  replyContextMetadata: unknown;

  @Column({
    name: 'processing_path',
    type: 'enum',
    enum: ProcessingPath,
  })
  processingPath: ProcessingPath;

  @Column({
    name: 'message_decision',
    type: 'enum',
    enum: MessageDecision,
    nullable: true,
  })
  messageDecision: MessageDecision | null;

  @Column({
    name: 'message_class',
    type: 'enum',
    enum: MessageClass,
    nullable: true,
  })
  messageClass: MessageClass | null;

  @Index()
  @Column({
    name: 'quality_status',
    type: 'enum',
    enum: RagQualityStatus,
    default: RagQualityStatus.CANDIDATE,
  })
  qualityStatus: RagQualityStatus;

  @Column({ name: 'retracted_at', type: 'timestamptz', nullable: true })
  retractedAt: Date | null;

  @Column({
    name: 'embedding_provider',
    type: 'varchar',
    length: 64,
    default: EMBEDDING_PROVIDER_NAMES.local,
  })
  embeddingProvider: string;

  @Column({
    name: 'embedding_model',
    type: 'varchar',
    length: 128,
    default: DEFAULT_EMBEDDING_MODEL,
  })
  embeddingModel: string;

  @Column({
    name: 'embedding_dimensions',
    type: 'int',
    default: DEFAULT_EMBEDDING_DIMENSIONS,
  })
  embeddingDimensions: number;

  @Column({
    name: 'embedding_version',
    type: 'varchar',
    length: 64,
    default: RAG_EMBEDDING_VERSION,
  })
  embeddingVersion: string;

  @Column({
    name: 'canonicalizer_version',
    type: 'varchar',
    length: 32,
    default: RAG_CANONICALIZER_VERSION,
  })
  canonicalizerVersion: string;

  @Column({
    name: 'skeleton_version',
    type: 'varchar',
    length: 32,
    default: RAG_SKELETON_VERSION,
  })
  skeletonVersion: string;

  @Column({ name: 'pipeline_version', type: 'varchar', length: 32 })
  pipelineVersion: string;

  @Column({
    name: 'schema_version',
    type: 'varchar',
    length: 32,
    default: RAG_SCHEMA_VERSION,
  })
  schemaVersion: string;

  @Index()
  @Column({ name: 'cluster_id', type: 'varchar', length: 128, nullable: true })
  clusterId: string | null;

  @Index()
  @Column({
    name: 'dataset_split',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  datasetSplit: string | null;

  @Column({
    name: 'dataset_version',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  datasetVersion: string | null;

  /**
   * Second part of the dataset identity (with `datasetVersion` and
   * `datasetRowId`, unique together). A row loaded from a labeled dataset
   * directory stores the manifest's `sourceDumpHash`; a row stored by the
   * corpus bootstrap stores its per-row fingerprint (run, canonical context
   * and versions), so a changed row's new experience and its retracted
   * predecessor never share one identity. Bootstrapped rows therefore belong
   * to no manifest identity.
   */
  @Column({
    name: 'source_dump_hash',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  sourceDumpHash: string | null;

  @Column({
    name: 'dataset_row_id',
    type: 'varchar',
    length: 128,
    nullable: true,
  })
  datasetRowId: string | null;

  @Index('rag_experiences_created_at_idx')
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
