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
  MessageOrigin,
  ProcessingStatus,
} from '../../common/enums';
import { Source } from '../../source/entities/source.entity';

@Entity('raw_messages')
@Index(['sourceId', 'externalMessageId'], { unique: true })
@Index(['sourceId', 'replyToExternalMessageId'])
@Index(['processingStatus'])
// Recent messages of one source, newest first (agent context tool).
@Index('raw_messages_source_published_at_idx', ['sourceId', 'publishedAt'])
export class RawMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @ManyToOne(() => Source, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id' })
  source: Source;

  @Column({ name: 'external_message_id' })
  externalMessageId: string;

  @Column({
    name: 'reply_to_external_message_id',
    type: 'varchar',
    nullable: true,
  })
  replyToExternalMessageId: string | null;

  @Column({ type: 'text' })
  text: string;

  @Column({ name: 'normalized_text', type: 'text', nullable: true })
  normalizedText: string | null;

  @Column({ name: 'text_hash', type: 'varchar', length: 64, nullable: true })
  textHash: string | null;

  @Column({ name: 'published_at', type: 'timestamptz' })
  publishedAt: Date;

  @Column({ name: 'edited_at', type: 'timestamptz', nullable: true })
  editedAt: Date | null;

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;

  @Column({
    name: 'processing_status',
    type: 'enum',
    enum: ProcessingStatus,
    default: ProcessingStatus.PENDING,
  })
  processingStatus: ProcessingStatus;

  @Column({ name: 'retry_count', type: 'int', default: 0 })
  retryCount: number;

  /** `MessageOrigin`: LIVE source traffic or BULK (demo ingestion, reprocessing). */
  @Column({
    name: 'ingest_origin',
    type: 'varchar',
    length: 8,
    default: MessageOrigin.LIVE,
  })
  ingestOrigin: MessageOrigin;

  @Column({ name: 'next_retry_at', type: 'timestamptz', nullable: true })
  nextRetryAt: Date | null;

  @Column({ name: 'raw_payload', type: 'jsonb', nullable: true })
  rawPayload: unknown;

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

  @Column({ name: 'contract_result_snapshot', type: 'jsonb', nullable: true })
  contractResultSnapshot: unknown;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
