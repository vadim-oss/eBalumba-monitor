import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { OfficialAlertType } from '../../common/enums';

@Entity('threat_official_alert_clears')
@Unique(['officialRegionCode', 'officialAlertType'])
export class ThreatOfficialAlertClear {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'official_region_code', type: 'varchar' })
  officialRegionCode: string;

  @Column({
    name: 'official_alert_type',
    type: 'enum',
    enum: OfficialAlertType,
  })
  officialAlertType: OfficialAlertType;

  @Column({ name: 'cleared_at', type: 'timestamptz' })
  clearedAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
