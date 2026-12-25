import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import {
  InputContractKind,
  MessageClass,
  MessageDecision,
  ProcessingPath,
  RagShadowGateDecision,
  ResolutionMethod,
  UnderstandingDownstreamStage,
  UnderstandingRunStatus,
} from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { LlmSkipReason } from '../llm-skip-reason';

@Entity('message_understanding_runs')
@Index(['rawMessageId', 'createdAt'])
@Index(['rawMessageId', 'supersededAt'])
// Capture backlog scans walk runs in creation order.
@Index('message_understanding_runs_created_at_idx', ['createdAt'])
@Index(
  'message_understanding_runs_current_raw_message_uidx',
  ['rawMessageId'],
  {
    unique: true,
    where: '"superseded_at" IS NULL',
  },
)
export class MessageUnderstandingRun {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'raw_message_id', type: 'uuid' })
  rawMessageId: string;

  @ManyToOne(() => RawMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'raw_message_id' })
  rawMessage: RawMessage;

  @Column({ name: 'reply_raw_message_id', type: 'uuid', nullable: true })
  replyRawMessageId: string | null;

  @Column({
    type: 'enum',
    enum: UnderstandingRunStatus,
  })
  status: UnderstandingRunStatus;

  @Column({
    name: 'processing_path',
    type: 'enum',
    enum: ProcessingPath,
  })
  processingPath: ProcessingPath;

  @Column({ name: 'pipeline_version', type: 'varchar', length: 32 })
  pipelineVersion: string;

  @Column({ name: 'schema_version', type: 'varchar', length: 32 })
  schemaVersion: string;

  @Column({ name: 'llm_provider', type: 'varchar', length: 64, nullable: true })
  llmProvider: string | null;

  @Column({ name: 'llm_model', type: 'varchar', length: 128, nullable: true })
  llmModel: string | null;

  @Column({ name: 'current_message_snapshot', type: 'jsonb' })
  currentMessageSnapshot: unknown;

  @Column({ name: 'reply_context_snapshot', type: 'jsonb', nullable: true })
  replyContextSnapshot: unknown;

  @Column({ name: 'extraction_snapshot', type: 'jsonb', nullable: true })
  extractionSnapshot: unknown;

  @Column({ name: 'result_snapshot', type: 'jsonb', nullable: true })
  resultSnapshot: unknown;

  @Column({ name: 'resolved_claims', type: 'jsonb', nullable: true })
  resolvedClaims: unknown;

  @Column({ name: 'rejected_claims', type: 'jsonb', nullable: true })
  rejectedClaims: unknown;

  @Column({ name: 'ambiguous_claims', type: 'jsonb', nullable: true })
  ambiguousClaims: unknown;

  @Column({ name: 'claims_need_llm', type: 'boolean', default: false })
  claimsNeedLlm: boolean;

  @Column({
    name: 'claims_link_reason',
    type: 'varchar',
    length: 128,
    default: '',
  })
  claimsLinkReason: string;

  /** `LlmSkipReason`: the LLM was needed but gave no answer. */
  @Column({
    name: 'llm_skip_reason',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  llmSkipReason: LlmSkipReason | null;

  @Column({
    name: 'rag_gate_decision',
    type: 'enum',
    enum: RagShadowGateDecision,
    nullable: true,
  })
  ragGateDecision: RagShadowGateDecision | null;

  @Column({ name: 'rag_gate_reasons', type: 'jsonb', nullable: true })
  ragGateReasons: string[] | null;

  @Column({ name: 'rag_corpus_revision', type: 'int', nullable: true })
  ragCorpusRevision: number | null;

  @Column({
    name: 'rag_evaluator_version',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  ragEvaluatorVersion: string | null;

  @Column({
    name: 'rag_gate_config_hash',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  ragGateConfigHash: string | null;

  @Column({ name: 'rag_neighbors', type: 'jsonb', nullable: true })
  ragNeighbors: Array<{ experienceId: string; score: number }> | null;

  @Column({ name: 'rag_duration_ms', type: 'int', nullable: true })
  ragDurationMs: number | null;

  @Column({
    name: 'message_decision',
    type: 'enum',
    enum: MessageDecision,
    default: MessageDecision.UNRESOLVED,
  })
  messageDecision: MessageDecision;

  @Column({
    name: 'message_class',
    type: 'enum',
    enum: MessageClass,
    default: MessageClass.UNCERTAIN,
  })
  messageClass: MessageClass;

  @Column({
    name: 'decision_confidence',
    type: 'float',
    default: 0,
  })
  decisionConfidence: number;

  @Column({ name: 'unknown_mentions', type: 'jsonb', nullable: true })
  unknownMentions: unknown;

  @Column({ name: 'understanding_evidence', type: 'text', nullable: true })
  understandingEvidence: string | null;

  @Column({ name: 'source_is_official', type: 'boolean', default: false })
  sourceIsOfficial: boolean;

  @Column({
    name: 'input_contract_kind',
    type: 'enum',
    enum: InputContractKind,
    default: InputContractKind.FREE_TEXT,
  })
  inputContractKind: InputContractKind;

  @Column({
    name: 'input_contract_id',
    type: 'varchar',
    length: 128,
    nullable: true,
  })
  inputContractId: string | null;

  @Column({
    name: 'input_contract_version',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  inputContractVersion: string | null;

  @Column({
    name: 'matched_contract_definition_id',
    type: 'uuid',
    nullable: true,
  })
  matchedContractDefinitionId: string | null;

  @Column({ name: 'contract_matched', type: 'boolean', default: false })
  contractMatched: boolean;

  @Column({ name: 'contract_validated', type: 'boolean', default: false })
  contractValidated: boolean;

  @Column({
    name: 'deterministic_finalization_eligible',
    type: 'boolean',
    default: false,
  })
  deterministicFinalizationEligible: boolean;

  @Column({
    name: 'deterministic_finalization_reason',
    type: 'varchar',
    length: 64,
    default: 'not_evaluated',
  })
  deterministicFinalizationReason: string;

  @Column({ name: 'parser_diagnostics', type: 'jsonb', nullable: true })
  parserDiagnostics: unknown;

  @Column({ name: 'unconsumed_text_length', type: 'int', default: 0 })
  unconsumedTextLength: number;

  @Column({ name: 'parser_key', type: 'varchar', length: 64, nullable: true })
  parserKey: string | null;

  @Column({
    name: 'parser_version',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  parserVersion: string | null;

  @Column({ name: 'structure_hints', type: 'jsonb', nullable: true })
  structureHints: unknown;

  @Column({ name: 'contract_parse_result', type: 'jsonb', nullable: true })
  contractParseResult: unknown;

  @Column({ name: 'duration_ms', type: 'int', default: 0 })
  durationMs: number;

  /**
   * How the pipeline decided the claims (`ProcessingState.decision`). Null
   * for runs the pipeline did not record: labeled corpus rows.
   */
  @Column({
    name: 'resolution_method',
    type: 'enum',
    enum: ResolutionMethod,
    nullable: true,
  })
  resolutionMethod: ResolutionMethod | null;

  /** Wall time per visited graph node (node key -> ms); null like `resolutionMethod`. */
  @Column({ name: 'node_durations_ms', type: 'jsonb', nullable: true })
  nodeDurationsMs: Record<string, number> | null;

  /** LLM requests of the run, see `LlmCallUsage`. */
  @Column({ name: 'llm_calls', type: 'int', default: 0 })
  llmCalls: number;

  @Column({ name: 'llm_cache_hits', type: 'int', default: 0 })
  llmCacheHits: number;

  @Column({ name: 'llm_fallback_uses', type: 'int', default: 0 })
  llmFallbackUses: number;

  @Column({ name: 'llm_budget_waits', type: 'int', default: 0 })
  llmBudgetWaits: number;

  @Column({ name: 'llm_budget_wait_ms', type: 'int', default: 0 })
  llmBudgetWaitMs: number;

  /** Largest LLM batch the message went out in; null without a batched request. */
  @Column({ name: 'llm_batch_size', type: 'int', nullable: true })
  llmBatchSize: number | null;

  @Column({ name: 'error', type: 'jsonb', nullable: true })
  error: unknown;

  @Column({
    name: 'downstream_stage',
    type: 'enum',
    enum: UnderstandingDownstreamStage,
    nullable: true,
  })
  downstreamStage: UnderstandingDownstreamStage | null;

  @Column({ name: 'downstream_error', type: 'jsonb', nullable: true })
  downstreamError: unknown;

  @Column({ name: 'previous_run_id', type: 'uuid', nullable: true })
  previousRunId: string | null;

  @Column({ name: 'superseded_by_run_id', type: 'uuid', nullable: true })
  supersededByRunId: string | null;

  @Column({ name: 'superseded_at', type: 'timestamptz', nullable: true })
  supersededAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
