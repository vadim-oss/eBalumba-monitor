import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';

/** The two backlogs of the RAG background worker. */
export enum RagWorkerStage {
  CAPTURE = 'capture',
  SHADOW = 'shadow',
}

/**
 * When the background worker may try a run again after a failed capture or
 * shadow attempt. Kept in the database so a restart does not retry every
 * failing run at once. A row whose `next_attempt_at` has passed does not
 * hold anything back; `infinity` parks a run whose attempt can never
 * succeed. Rows go away with their run.
 */
@Entity('rag_worker_deferrals')
@Index('rag_worker_deferrals_stage_next_attempt_idx', [
  'stage',
  'nextAttemptAt',
])
export class RagWorkerDeferral {
  @PrimaryColumn({ name: 'message_understanding_run_id', type: 'uuid' })
  messageUnderstandingRunId: string;

  @PrimaryColumn({ type: 'varchar', length: 16 })
  stage: RagWorkerStage;

  @ManyToOne(() => MessageUnderstandingRun, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_understanding_run_id' })
  messageUnderstandingRun: MessageUnderstandingRun;

  @Column({ name: 'next_attempt_at', type: 'timestamptz' })
  nextAttemptAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
