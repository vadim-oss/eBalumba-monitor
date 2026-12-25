import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  SeedOrigin,
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatScope,
  ThreatType,
} from '../../common/enums';

@Entity('threat_detection_rules')
@Index(['matchType', 'normalizedExpression'], { unique: true })
@Index(['enabled'])
export class ThreatDetectionRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  expression: string;

  @Column({ name: 'normalized_expression', type: 'varchar', nullable: true })
  normalizedExpression: string | null;

  @Column({
    name: 'match_type',
    type: 'enum',
    enum: ThreatDetectionMatchType,
  })
  matchType: ThreatDetectionMatchType;

  @Column({ type: 'enum', enum: SignalKind })
  kind: SignalKind;

  @Column({
    name: 'threat_type',
    type: 'enum',
    enum: ThreatType,
    nullable: true,
  })
  threatType: ThreatType | null;

  @Column({ type: 'enum', enum: ThreatAction, default: ThreatAction.START })
  action: ThreatAction;

  @Column({
    name: 'info_horizon',
    type: 'enum',
    enum: InfoHorizon,
    nullable: true,
  })
  infoHorizon: InfoHorizon | null;

  @Column({
    name: 'scope_hint',
    type: 'enum',
    enum: ThreatScope,
    nullable: true,
  })
  scopeHint: ThreatScope | null;

  @Column({
    name: 'mentioned_models',
    type: 'varchar',
    array: true,
    default: [],
  })
  mentionedModels: string[];

  @Column({ type: 'int', default: 0 })
  priority: number;

  @Column({ type: 'int', default: 0 })
  specificity: number;

  @Column({ default: true })
  enabled: boolean;

  @Column({ type: 'enum', enum: SeedOrigin, default: SeedOrigin.SEED })
  source: SeedOrigin;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
