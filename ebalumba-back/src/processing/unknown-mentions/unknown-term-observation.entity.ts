import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import {
  MessageClass,
  ThreatType,
  UnknownSemanticRole,
} from '../../common/enums';
import { MessageUnderstandingRun } from '../entities/message-understanding-run.entity';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';

@Entity('unknown_term_observations')
@Unique('unknown_term_observations_span_uidx', [
  'messageUnderstandingRunId',
  'start',
  'end',
  'normalizedText',
])
@Index(['normalizedText', 'supersededAt'])
@Index(['rawMessageId'])
export class UnknownTermObservation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'message_understanding_run_id', type: 'uuid' })
  messageUnderstandingRunId: string;

  @ManyToOne(() => MessageUnderstandingRun, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_understanding_run_id' })
  messageUnderstandingRun: MessageUnderstandingRun;

  @Column({ name: 'raw_message_id', type: 'uuid' })
  rawMessageId: string;

  @ManyToOne(() => RawMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'raw_message_id' })
  rawMessage: RawMessage;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @Column({ name: 'surface_text', type: 'varchar', length: 80 })
  surfaceText: string;

  @Column({ name: 'normalized_text', type: 'varchar', length: 80 })
  normalizedText: string;

  @Column({ type: 'int' })
  start: number;

  @Column({ type: 'int' })
  end: number;

  @Column({
    name: 'semantic_role',
    type: 'enum',
    enum: UnknownSemanticRole,
  })
  semanticRole: UnknownSemanticRole;

  @Column({
    name: 'predicted_threat_type',
    type: 'enum',
    enum: ThreatType,
    nullable: true,
  })
  predictedThreatType: ThreatType | null;

  @Column({ name: 'prediction_confidence', type: 'float', default: 0 })
  predictionConfidence: number;

  @Column({
    name: 'message_class',
    type: 'enum',
    enum: MessageClass,
  })
  messageClass: MessageClass;

  @Column({ type: 'jsonb', default: {} })
  evidence: unknown;

  @Column({ name: 'event_created', type: 'boolean', default: false })
  eventCreated: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'superseded_at', type: 'timestamptz', nullable: true })
  supersededAt: Date | null;
}
