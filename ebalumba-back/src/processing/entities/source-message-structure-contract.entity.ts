import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { SeedOrigin } from '../../common/enums';
import { Source } from '../../source/entities/source.entity';
import { MessageStructureContract } from './message-structure-contract.entity';

@Entity('source_message_structure_contracts')
@Index(['sourceId', 'contractId'], { unique: true })
export class SourceMessageStructureContract {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @ManyToOne(() => Source, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id' })
  source: Source;

  @Column({ name: 'contract_id', type: 'uuid' })
  contractId: string;

  @ManyToOne(() => MessageStructureContract, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'contract_id' })
  contract: MessageStructureContract;

  @Column({ default: true })
  enabled: boolean;

  @Column({ name: 'priority_override', type: 'int', nullable: true })
  priorityOverride: number | null;

  @Column({
    type: 'enum',
    enum: SeedOrigin,
    default: SeedOrigin.SEED,
  })
  origin: SeedOrigin;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
