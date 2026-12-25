import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { ThreatType } from '../../common/enums';
import { InfoEvent } from './info-event.entity';
import { Signal } from './signal.entity';

@Entity('info_event_items')
@Index(['infoEventId', 'signalId'], { unique: true })
export class InfoEventItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'info_event_id', type: 'uuid' })
  infoEventId: string;

  @ManyToOne(() => InfoEvent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'info_event_id' })
  infoEvent: InfoEvent;

  @Column({ name: 'signal_id', type: 'uuid' })
  signalId: string;

  @ManyToOne(() => Signal, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'signal_id' })
  signal: Signal;

  @Column({
    name: 'threat_type',
    type: 'enum',
    enum: ThreatType,
    nullable: true,
  })
  threatType: ThreatType | null;

  @Column({ name: 'forecast_from', type: 'timestamptz', nullable: true })
  forecastFrom: Date | null;

  @Column({ name: 'forecast_to', type: 'timestamptz', nullable: true })
  forecastTo: Date | null;

  @Column({ type: 'float', default: 0 })
  confidence: number;

  @Column({
    name: 'mentioned_models',
    type: 'varchar',
    array: true,
    default: [],
  })
  mentionedModels: string[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
