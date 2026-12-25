import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { RagCorpusState } from './entities/rag-corpus-state.entity';

const SINGLETON_ID = 1;

@Injectable()
export class RagCorpusRevisionService {
  private readonly logger = new Logger(RagCorpusRevisionService.name);

  constructor(
    @InjectRepository(RagCorpusState)
    private readonly state: Repository<RagCorpusState>,
  ) {}

  /** Inside a transaction, pass its manager so the read sees its writes. */
  async currentRevision(manager?: EntityManager): Promise<number> {
    const row = await this.ensureRowWith(
      manager ? manager.getRepository(RagCorpusState) : this.state,
    );
    return row.revision;
  }

  /** Advances the corpus revision; `reason` names the corpus change in the log. */
  async bump(reason: string, manager?: EntityManager): Promise<number> {
    const repo = manager ? manager.getRepository(RagCorpusState) : this.state;
    await this.ensureRowWith(repo);
    await repo.increment({ id: SINGLETON_ID }, 'revision', 1);
    const row = await repo.findOneByOrFail({ id: SINGLETON_ID });
    this.logger.log(
      JSON.stringify({
        event: 'rag_corpus_revision_bumped',
        reason,
        revision: row.revision,
      }),
    );
    return row.revision;
  }

  /** Inputs hash of the last startup corpus bootstrap, or null if none ran. */
  async bootstrapInputsHash(): Promise<string | null> {
    const row = await this.ensureRow();
    return row.bootstrapInputsHash;
  }

  async recordBootstrap(inputsHash: string): Promise<void> {
    await this.ensureRow();
    await this.state.update(
      { id: SINGLETON_ID },
      { bootstrapInputsHash: inputsHash, bootstrappedAt: new Date() },
    );
  }

  private async ensureRow(): Promise<RagCorpusState> {
    return this.ensureRowWith(this.state);
  }

  /**
   * The singleton row is created on first use. Concurrent first callers
   * (several messages processed at once on an empty database) all try the
   * insert; `ON CONFLICT DO NOTHING` lets exactly one of them win and the
   * others read the row it created.
   */
  private async ensureRowWith(
    repo: Repository<RagCorpusState>,
  ): Promise<RagCorpusState> {
    const existing = await repo.findOne({ where: { id: SINGLETON_ID } });
    if (existing) {
      return existing;
    }
    await repo
      .createQueryBuilder()
      .insert()
      .values({ id: SINGLETON_ID, revision: 1 })
      .orIgnore()
      .execute();
    return repo.findOneByOrFail({ id: SINGLETON_ID });
  }
}
