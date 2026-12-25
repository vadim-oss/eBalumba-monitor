import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * Singleton row (`id = 1`) describing the RAG corpus as a whole: its
 * revision, bumped on every quality change, and what the startup corpus
 * bootstrap last stored.
 */
@Entity('rag_corpus_state')
export class RagCorpusState {
  @PrimaryColumn({ type: 'int' })
  id: number;

  @Column({ type: 'int', default: 1 })
  revision: number;

  /**
   * Hash of the inputs the startup bootstrap last stored the labeled corpus
   * from (file, seed catalogues, code and embedding versions); null until
   * the first startup bootstrap.
   */
  @Column({
    name: 'bootstrap_inputs_hash',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  bootstrapInputsHash: string | null;

  @Column({ name: 'bootstrapped_at', type: 'timestamptz', nullable: true })
  bootstrappedAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
