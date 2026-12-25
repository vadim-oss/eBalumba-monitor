import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { AliasKind, SeedOrigin } from '../../common/enums';
import { Region } from './region.entity';

@Entity('location_aliases')
@Index(['phrase'])
@Index(['normalizedPhrase'])
@Index(['normalizedPhrase', 'regionId'], { unique: true })
export class LocationAlias {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  phrase: string;

  @Column({ name: 'normalized_phrase' })
  normalizedPhrase: string;

  @Column({
    type: 'enum',
    enum: AliasKind,
    default: AliasKind.SETTLEMENT,
  })
  kind: AliasKind;

  @Column({ name: 'region_id', type: 'uuid' })
  regionId: string;

  @ManyToOne(() => Region, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'region_id' })
  region: Region;

  @Column({ name: 'scope_state_name', type: 'varchar', nullable: true })
  scopeStateName: string | null;

  @Column({ name: 'scope_district_name', type: 'varchar', nullable: true })
  scopeDistrictName: string | null;

  @Column({ name: 'scope_source_id', type: 'uuid', nullable: true })
  scopeSourceId: string | null;

  /**
   * Settlement kind of the settlement behind a SETTLEMENT alias, as the seed
   * gives it (`city`, `town`, `village`).
   */
  @Column({ name: 'settlement_place_type', type: 'varchar', nullable: true })
  settlementPlaceType?: string | null;

  /** Whether that settlement is its community's center; null when unknown. */
  @Column({ name: 'is_community_center', type: 'boolean', nullable: true })
  isCommunityCenter?: boolean | null;

  @Column({ type: 'float', default: 0.5 })
  confidence: number;

  @Column({ type: 'enum', enum: SeedOrigin, default: SeedOrigin.SEED })
  source: SeedOrigin;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true })
  lastSeenAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
