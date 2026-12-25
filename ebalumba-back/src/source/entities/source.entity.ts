import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { SourceType } from '../../common/enums';

@Entity('sources')
@Index(['type', 'externalId'], { unique: true })
export class Source {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column({ type: 'enum', enum: SourceType })
  type: SourceType;

  @Column({ name: 'external_id', type: 'varchar', nullable: true })
  externalId: string | null;

  @Column({ default: true })
  enabled: boolean;

  @Column({
    name: 'trust_weight',
    type: 'float',
    default: 0.5,
  })
  trustWeight: number;

  @Column({ name: 'default_region_id', type: 'uuid', nullable: true })
  defaultRegionId: string | null;

  @Column({ name: 'is_official', default: false })
  isOfficial: boolean;

  @Column({ name: 'last_external_message_id', type: 'varchar', nullable: true })
  lastExternalMessageId: string | null;

  /**
   * Signatures the channel appends to its posts (`-- Northfield Watch`); an edit
   * that only adds or changes one is not reprocessed.
   */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  signatures: string[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
