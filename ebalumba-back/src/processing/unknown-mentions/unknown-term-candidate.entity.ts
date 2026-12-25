import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { UnknownSemanticRole } from '../../common/enums';

export interface UnknownTermTypeDistributionEntry {
  threatType: string | null;
  count: number;
  avgConfidence: number;
  provider: string | null;
  model: string | null;
  promptVersion: string | null;
  schemaVersion: string | null;
}

@Entity('unknown_term_candidates')
@Unique('unknown_term_candidates_normalized_uidx', ['normalizedText'])
export class UnknownTermCandidate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'normalized_text', type: 'varchar', length: 80 })
  normalizedText: string;

  @Column({ type: 'jsonb', default: [] })
  variants: string[];

  @Column({ name: 'occurrence_count', type: 'int', default: 0 })
  occurrenceCount: number;

  @Column({ name: 'distinct_source_count', type: 'int', default: 0 })
  distinctSourceCount: number;

  @Column({ name: 'actionable_count', type: 'int', default: 0 })
  actionableCount: number;

  @Column({ name: 'non_actionable_count', type: 'int', default: 0 })
  nonActionableCount: number;

  @Column({ name: 'threat_type_distribution', type: 'jsonb', default: [] })
  threatTypeDistribution: UnknownTermTypeDistributionEntry[];

  @Column({
    name: 'semantic_role',
    type: 'enum',
    enum: UnknownSemanticRole,
    default: UnknownSemanticRole.OTHER,
  })
  semanticRole: UnknownSemanticRole;

  @Column({ name: 'first_seen_at', type: 'timestamptz' })
  firstSeenAt: Date;

  @Column({ name: 'last_seen_at', type: 'timestamptz' })
  lastSeenAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
