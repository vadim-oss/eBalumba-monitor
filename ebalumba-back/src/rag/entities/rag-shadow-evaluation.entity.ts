import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { RagShadowGateDecision } from '../../common/enums';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { RagExperience } from './rag-experience.entity';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { RagRetrievalMode } from '../rag.constants';

@Entity('rag_shadow_evaluations')
@Index(
  'rag_shadow_evaluations_idempotency_uidx',
  [
    'messageUnderstandingRunId',
    'evaluatorVersion',
    'corpusRevision',
    'gateConfigHash',
  ],
  { unique: true },
)
export class RagShadowEvaluation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ name: 'message_understanding_run_id', type: 'uuid' })
  messageUnderstandingRunId: string;

  @ManyToOne(() => MessageUnderstandingRun, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_understanding_run_id' })
  messageUnderstandingRun: MessageUnderstandingRun;

  @Index()
  @Column({ name: 'query_experience_id', type: 'uuid', nullable: true })
  queryExperienceId: string | null;

  @ManyToOne(() => RagExperience, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'query_experience_id' })
  queryExperience: RagExperience | null;

  @Column({ name: 'evaluator_version', type: 'varchar', length: 32 })
  evaluatorVersion: string;

  @Column({ name: 'corpus_revision', type: 'int' })
  corpusRevision: number;

  @Column({ name: 'embedding_provider', type: 'varchar', length: 64 })
  embeddingProvider: string;

  @Column({ name: 'embedding_model', type: 'varchar', length: 128 })
  embeddingModel: string;

  @Column({ name: 'embedding_revision', type: 'varchar', length: 64 })
  embeddingRevision: string;

  @Column({ name: 'embedding_dimensions', type: 'int' })
  embeddingDimensions: number;

  @Column({ name: 'gate_config_hash', type: 'varchar', length: 64 })
  gateConfigHash: string;

  @Column({ name: 'neighbors', type: 'jsonb' })
  neighbors: unknown;

  /** Retrieval mode that produced `neighbors` (`RAG_RETRIEVAL_MODE`). */
  @Column({
    name: 'retrieval_mode',
    type: 'varchar',
    length: 16,
    default: 'vector',
  })
  retrievalMode: RagRetrievalMode;

  @Column({ name: 'skeleton_consensus', type: 'jsonb' })
  skeletonConsensus: unknown;

  @Column({ name: 'candidate_claims', type: 'jsonb' })
  candidateClaims: ResolvedClaim[];

  @Column({
    name: 'gate_decision',
    type: 'enum',
    enum: RagShadowGateDecision,
  })
  gateDecision: RagShadowGateDecision;

  @Column({ name: 'gate_reasons', type: 'jsonb' })
  gateReasons: string[];

  @Column({
    name: 'conflicting_skeleton_margin',
    type: 'float8',
    nullable: true,
  })
  conflictingSkeletonMargin: number | null;

  @Column({ name: 'reference_claims', type: 'jsonb' })
  referenceClaims: ResolvedClaim[];

  @Column({ name: 'exact_match', type: 'boolean', nullable: true })
  exactMatch: boolean | null;

  @Column({ name: 'mismatch_reasons', type: 'jsonb' })
  mismatchReasons: string[];

  @Column({ name: 'duration_ms', type: 'int' })
  durationMs: number;

  @Column({ name: 'query_context_representation', type: 'text', default: '' })
  queryContextRepresentation: string;

  @Column({
    name: 'query_context_representation_version',
    type: 'varchar',
    length: 32,
  })
  queryContextRepresentationVersion: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
