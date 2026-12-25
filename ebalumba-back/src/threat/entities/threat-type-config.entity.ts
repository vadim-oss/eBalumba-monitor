import { Column, Entity, PrimaryColumn } from 'typeorm';
import { ThreatType } from '../../common/enums';

/** One hazard type of the catalogue, seeded from `seeds/threat-types.json`. */
@Entity('threat_type_configs')
export class ThreatTypeConfig {
  @PrimaryColumn({ type: 'enum', enum: ThreatType })
  id: ThreatType;

  @Column({ unique: true })
  code: string;

  /** Family root of a sub-type; null for roots and flat types. */
  @Column({ type: 'varchar', nullable: true })
  parent: ThreatType | null;

  @Column({ name: 'display_name' })
  displayName: string;

  @Column({ name: 'speech_label' })
  speechLabel: string;

  /** Material icon name rendered by the client. */
  @Column()
  icon: string;

  @Column({ name: 'map_color' })
  mapColor: string;

  /** Notification sound class (`HAZARD_SOUND_CLASSES`) the client announces with. */
  @Column({ name: 'default_sound' })
  defaultSound: string;

  @Column({ name: 'default_ttl_minutes' })
  defaultTtlMinutes: number;

  @Column()
  severity: number;
}
