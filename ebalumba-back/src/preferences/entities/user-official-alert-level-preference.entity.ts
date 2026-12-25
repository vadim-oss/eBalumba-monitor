import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { OfficialAlertLevel } from '../../common/enums';
import { Installation } from '../../installation/entities/installation.entity';

@Entity('user_official_alert_level_preferences')
@Unique(['installationId', 'alertLevel'])
export class UserOfficialAlertLevelPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'installation_id', type: 'uuid' })
  installationId: string;

  @ManyToOne(() => Installation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'installation_id' })
  installation: Installation;

  @Column({ name: 'alert_level', type: 'enum', enum: OfficialAlertLevel })
  alertLevel: OfficialAlertLevel;

  @Column({ name: 'sound_enabled', default: true })
  soundEnabled: boolean;

  @Column({ name: 'text_to_speech', default: false })
  textToSpeech: boolean;
}
