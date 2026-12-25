import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { OfficialAlertLevel, OfficialAlertType } from '../../common/enums';
import {
  OfficialActiveAlertItem,
  type OfficialAlertTypeWatermarks,
} from '../official-region-alert.interface';

/** Current aggregated official alert state, one row per official region code. */
@Entity('official_region_alerts')
@Index(['active'])
@Index(['updatedAt'])
export class OfficialRegionAlertEntity {
  /** `regions.official_region_code` of the alerted region. */
  @PrimaryColumn({ name: 'region_code', type: 'varchar' })
  regionCode: string;

  @Column({ name: 'region_name', type: 'varchar' })
  regionName: string;

  @Column({ name: 'alert_type', type: 'enum', enum: OfficialAlertType })
  alertType: OfficialAlertType;

  /** Aggregated severity; null for inactive regions. */
  @Column({
    name: 'alert_level',
    type: 'enum',
    enum: OfficialAlertLevel,
    nullable: true,
  })
  alertLevel: OfficialAlertLevel | null;

  @Column({ default: false })
  active: boolean;

  @Column({
    name: 'active_alerts',
    type: 'jsonb',
    default: () => "'[]'",
  })
  activeAlerts: OfficialActiveAlertItem[];

  /** Time of the latest applied change per alert type (see the interface). */
  @Column({
    name: 'type_updated_at',
    type: 'jsonb',
    default: () => "'{}'",
  })
  typeUpdatedAt: OfficialAlertTypeWatermarks;

  @Column({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'int', default: 1 })
  version: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'record_updated_at', type: 'timestamptz' })
  recordUpdatedAt: Date;
}
