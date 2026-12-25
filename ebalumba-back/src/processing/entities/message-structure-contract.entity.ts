import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { SeedOrigin } from '../../common/enums';

@Entity('message_structure_contracts')
@Index(['code', 'version'], { unique: true })
export class MessageStructureContract {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  code: string;

  @Column({ type: 'varchar', length: 32 })
  version: string;

  @Column({ name: 'parser_key', type: 'varchar', length: 64 })
  parserKey: string;

  @Column({ name: 'parser_version', type: 'varchar', length: 32, default: '1' })
  parserVersion: string;

  @Column({
    name: 'output_schema_version',
    type: 'varchar',
    length: 32,
  })
  outputSchemaVersion: string;

  @Column({ default: true })
  enabled: boolean;

  @Column({ type: 'int', default: 0 })
  priority: number;

  @Column({ name: 'full_match_required', default: true })
  fullMatchRequired: boolean;

  @Column({ name: 'supports_multiple_claims', default: false })
  supportsMultipleClaims: boolean;

  @Column({ name: 'supports_reply_semantics', default: false })
  supportsReplySemantics: boolean;

  @Column({ type: 'text', default: '' })
  description: string;

  @Column({ type: 'jsonb', nullable: true })
  config: unknown;

  @Column({ name: 'config_hash', type: 'varchar', length: 64, nullable: true })
  configHash: string | null;

  @Column({
    name: 'definition_hash',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  definitionHash: string | null;

  @Column({
    type: 'enum',
    enum: SeedOrigin,
    default: SeedOrigin.SEED,
  })
  origin: SeedOrigin;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
