import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Signal } from './signal.entity';
import { ThreatEvent } from './threat-event.entity';

@Entity('threat_event_evidence')
@Index(
  'threat_event_evidence_event_signal_uidx',
  ['threatEventId', 'signalId'],
  {
    unique: true,
  },
)
@Index('threat_event_evidence_signal_id_idx', ['signalId'])
export class ThreatEventEvidence {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'threat_event_id', type: 'uuid' })
  threatEventId: string;

  @ManyToOne(() => ThreatEvent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'threat_event_id' })
  threatEvent: ThreatEvent;

  @Column({ name: 'signal_id', type: 'uuid' })
  signalId: string;

  @ManyToOne(() => Signal, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'signal_id' })
  signal: Signal;

  @Column({ name: 'source_id', type: 'uuid' })
  sourceId: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
