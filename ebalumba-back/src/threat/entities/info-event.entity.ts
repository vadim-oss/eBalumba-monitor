import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { InfoEventStatus, InfoHorizon, ThreatScope } from '../../common/enums';

@Entity('info_events')
@Index(['horizon', 'status'])
@Index(['countryId', 'status'])
@Index(['stateId', 'status'])
export class InfoEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({
    type: 'enum',
    enum: InfoEventStatus,
    default: InfoEventStatus.ACTIVE,
  })
  status: InfoEventStatus;

  @Column({ name: 'scope_type', type: 'enum', enum: ThreatScope })
  scopeType: ThreatScope;

  @Column({ name: 'country_id', type: 'uuid', nullable: true })
  countryId: string | null;

  @Column({ name: 'state_id', type: 'uuid', nullable: true })
  stateId: string | null;

  @Column({ type: 'enum', enum: InfoHorizon })
  horizon: InfoHorizon;

  @Column({ name: 'summary', type: 'text', nullable: true })
  summary: string | null;

  @Column({ name: 'last_evidence_at', type: 'timestamptz' })
  lastEvidenceAt: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ default: 1 })
  version: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
