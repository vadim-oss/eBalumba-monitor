import type { Repository } from 'typeorm';
import type { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';

/**
 * In-memory stand-in for the singleton table: `findOne` sees the row only
 * after an insert, and a second insert of the same id is ignored the way
 * `ON CONFLICT DO NOTHING` ignores it.
 */
function singletonTable() {
  let row: RagCorpusState | null = null;
  const inserts: string[] = [];
  const execute = jest.fn(() => {
    if (row) {
      inserts.push('ignored');
    } else {
      row = {
        id: 1,
        revision: 1,
        bootstrapInputsHash: null,
        bootstrappedAt: null,
        updatedAt: new Date(),
      };
      inserts.push('inserted');
    }
    return Promise.resolve({});
  });
  const orIgnore = jest.fn(() => ({ execute }));
  const repo = {
    findOne: jest.fn(() => Promise.resolve(row)),
    findOneByOrFail: jest.fn(() =>
      row ? Promise.resolve(row) : Promise.reject(new Error('missing row')),
    ),
    save: jest.fn(),
    update: jest.fn((_where: unknown, fields: Partial<RagCorpusState>) => {
      if (row) {
        Object.assign(row, fields);
      }
      return Promise.resolve({});
    }),
    createQueryBuilder: () => ({
      insert: () => ({ values: () => ({ orIgnore }) }),
    }),
  };
  return {
    service: new RagCorpusRevisionService(
      repo as unknown as Repository<RagCorpusState>,
    ),
    repo,
    orIgnore,
    inserts,
  };
}

describe('RagCorpusRevisionService', () => {
  it('creates the row once when first callers race on an empty table', async () => {
    const { service, repo, orIgnore, inserts } = singletonTable();

    const revisions = await Promise.all([
      service.currentRevision(),
      service.currentRevision(),
      service.currentRevision(),
    ]);

    expect(revisions).toEqual([1, 1, 1]);
    expect(orIgnore).toHaveBeenCalledTimes(3);
    expect(inserts).toEqual(['inserted', 'ignored', 'ignored']);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('reads an existing row without inserting', async () => {
    const { service, orIgnore } = singletonTable();
    await service.currentRevision();
    orIgnore.mockClear();

    await expect(service.currentRevision()).resolves.toBe(1);

    expect(orIgnore).not.toHaveBeenCalled();
  });

  it('records the inputs hash of the startup bootstrap on the singleton row', async () => {
    const { service } = singletonTable();

    await expect(service.bootstrapInputsHash()).resolves.toBeNull();
    await service.recordBootstrap('a'.repeat(64));

    await expect(service.bootstrapInputsHash()).resolves.toBe('a'.repeat(64));
  });
});
