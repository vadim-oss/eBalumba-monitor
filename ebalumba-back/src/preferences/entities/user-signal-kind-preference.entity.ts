import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { SignalKind } from '../../common/enums';
import { Installation } from '../../installation/entities/installation.entity';

@Entity('user_signal_kind_preferences')
@Unique(['installationId', 'signalKind'])
export class UserSignalKindPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'installation_id', type: 'uuid' })
  installationId: string;

  @ManyToOne(() => Installation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'installation_id' })
  installation: Installation;

  @Column({ name: 'signal_kind', type: 'enum', enum: SignalKind })
  signalKind: SignalKind;

  @Column({ name: 'display_enabled', default: true })
  displayEnabled: boolean;

  @Column({ name: 'text_to_speech', default: false })
  textToSpeech: boolean;
}
