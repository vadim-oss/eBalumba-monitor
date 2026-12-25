import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { ThreatType } from '../../common/enums';
import { Installation } from '../../installation/entities/installation.entity';

@Entity('user_threat_preferences')
@Unique(['installationId', 'threatType'])
export class UserThreatPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'installation_id', type: 'uuid' })
  installationId: string;

  @ManyToOne(() => Installation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'installation_id' })
  installation: Installation;

  @Column({ name: 'threat_type', type: 'enum', enum: ThreatType })
  threatType: ThreatType;

  @Column({ name: 'display_enabled', default: true })
  displayEnabled: boolean;

  @Column({ name: 'sound_enabled', default: true })
  soundEnabled: boolean;

  @Column({ name: 'text_to_speech', default: false })
  textToSpeech: boolean;
}
