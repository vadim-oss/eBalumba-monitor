import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  MovementDirection,
  ThreatEndReason,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../../common/enums';

@Entity('threat_events')
@Index(['threatType', 'status'])
@Index(['communityId', 'status'])
@Index(['stateId', 'status'])
@Index(['countryId', 'status'])
@Index(['districtId', 'status'])
export class ThreatEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'threat_type', type: 'enum', enum: ThreatType })
  threatType: ThreatType;

  @Column({ type: 'enum', enum: ThreatStatus, default: ThreatStatus.ACTIVE })
  status: ThreatStatus;

  @Column({ name: 'scope_type', type: 'enum', enum: ThreatScope })
  scopeType: ThreatScope;

  @Column({ name: 'country_id', type: 'uuid', nullable: true })
  countryId: string | null;

  @Column({ name: 'state_id', type: 'uuid', nullable: true })
  stateId: string | null;

  @Column({ name: 'community_id', type: 'uuid', nullable: true })
  communityId: string | null;

  /**
   * The district of the event's place: for a STATE event from a district
   * mention it keeps districts of one state apart and places the map marker;
   * for a COMMUNITY event it is the community's district.
   */
  @Column({ name: 'district_id', type: 'uuid', nullable: true })
  districtId: string | null;

  @Column({ type: 'float', default: 0 })
  confidence: number;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;

  @Column({ name: 'last_evidence_at', type: 'timestamptz' })
  lastEvidenceAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt: Date | null;

  @Column({ default: 1 })
  version: number;

  @Column({ name: 'ttl_minutes' })
  ttlMinutes: number;

  @Column({
    name: 'movement_direction',
    type: 'enum',
    enum: MovementDirection,
    nullable: true,
  })
  movementDirection: MovementDirection | null;

  @Column({
    name: 'end_reason',
    type: 'enum',
    enum: ThreatEndReason,
    nullable: true,
  })
  endReason: ThreatEndReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
