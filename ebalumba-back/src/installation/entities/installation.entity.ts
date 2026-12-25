import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { LocationMode, Platform } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';

@Entity('installations')
export class Installation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'enum', enum: Platform, default: Platform.ANDROID })
  platform: Platform;

  @Column({ name: 'home_community_id', type: 'uuid', nullable: true })
  homeCommunityId: string | null;

  @ManyToOne(() => Region, { nullable: true })
  @JoinColumn({ name: 'home_community_id' })
  homeCommunity: Region | null;

  @Column({ name: 'current_community_id', type: 'uuid', nullable: true })
  currentCommunityId: string | null;

  @ManyToOne(() => Region, { nullable: true })
  @JoinColumn({ name: 'current_community_id' })
  currentCommunity: Region | null;

  @Column({ name: 'state_id', type: 'uuid', nullable: true })
  stateId: string | null;

  @ManyToOne(() => Region, { nullable: true })
  @JoinColumn({ name: 'state_id' })
  state: Region | null;

  @Column({
    name: 'location_mode',
    type: 'enum',
    enum: LocationMode,
    default: LocationMode.MANUAL,
  })
  locationMode: LocationMode;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true })
  lastSeenAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
