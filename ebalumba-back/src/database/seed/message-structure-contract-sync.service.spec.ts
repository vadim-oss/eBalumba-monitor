import { SeedOrigin, SourceType } from '../../common/enums';
import { MessageStructureContractSyncService } from './message-structure-contract-sync.service';
import {
  loadMessageStructureContractSeeds,
  type SourceMessageStructureContractSeed,
} from './message-structure-contract.loader';
import type { EntityManager } from 'typeorm';

function memoryRepo(rows: Array<Record<string, unknown>>) {
  return {
    async findOne({ where }: { where: Record<string, unknown> }) {
      return (
        rows.find((row) =>
          Object.entries(where).every(([key, value]) => row[key] === value),
        ) ?? null
      );
    },
    async find({ where }: { where?: Record<string, unknown> } = {}) {
      if (!where) {
        return rows;
      }
      return rows.filter((row) =>
        Object.entries(where).every(([key, value]) => row[key] === value),
      );
    },
    create(value: Record<string, unknown>) {
      return { id: `id-${rows.length + 1}`, ...value };
    },
    async save(value: Record<string, unknown>) {
      const existing = rows.find((row) => row.id === value.id);
      if (existing) {
        Object.assign(existing, value);
      } else {
        rows.push(value);
      }
      return value;
    },
    async count({ where }: { where: Record<string, unknown> }) {
      return rows.filter((row) =>
        Object.entries(where).every(([key, value]) => row[key] === value),
      ).length;
    },
  };
}

interface MemoryTables {
  contracts: Array<Record<string, unknown>>;
  bindings: Array<Record<string, unknown>>;
  sources: Array<Record<string, unknown>>;
}

function repositoryFor(tables: MemoryTables, entity: { name: string }) {
  if (entity.name === 'MessageStructureContract') {
    return memoryRepo(tables.contracts);
  }
  if (entity.name === 'SourceMessageStructureContract') {
    return memoryRepo(tables.bindings);
  }
  return memoryRepo(tables.sources);
}

function managerFor(tables: MemoryTables): EntityManager {
  return {
    getRepository(entity: { name: string }) {
      return repositoryFor(tables, entity);
    },
  } as unknown as EntityManager;
}

describe('message structure contract sync', () => {
  const wireStatus = loadMessageStructureContractSeeds().find(
    (item) => item.code === 'WIRE_STATUS_V1',
  );
  if (!wireStatus) {
    throw new Error('missing WIRE_STATUS_V1 seed');
  }
  const wireBinding: SourceMessageStructureContractSeed = {
    sourceType: SourceType.HTTP_API,
    sourceExternalId: 'arcadia-emergency-wire',
    contractCode: wireStatus.code,
    contractVersion: wireStatus.version,
    enabled: true,
    priorityOverride: null,
  };
  const wireSource = {
    id: 'src-1',
    type: SourceType.HTTP_API,
    externalId: 'arcadia-emergency-wire',
  };

  function service(
    transaction: (
      work: (manager: EntityManager) => Promise<unknown>,
    ) => Promise<unknown>,
  ) {
    return new MessageStructureContractSyncService({ transaction } as never);
  }

  it('skips a binding whose source is missing', async () => {
    const tables = {
      contracts: [] as Array<Record<string, unknown>>,
      bindings: [] as Array<Record<string, unknown>>,
      sources: [] as Array<Record<string, unknown>>,
    };
    const sync = service(async (work) => work(managerFor(tables)));
    const stats = await sync.syncWithManager(managerFor(tables), {
      definitions: [wireStatus],
      bindings: [wireBinding],
    });
    expect(stats).toMatchObject({
      inserted: 1,
      bindingsInserted: 0,
      skippedMissingSource: 1,
    });
    expect(tables.bindings).toEqual([]);
  });

  it('disables a stale binding the seed does not list', async () => {
    const tables = {
      contracts: [] as Array<Record<string, unknown>>,
      bindings: [
        {
          id: 'bind-old',
          sourceId: 'src-1',
          contractId: 'contract-old',
          enabled: true,
          origin: SeedOrigin.SEED,
          priorityOverride: null,
        },
      ],
      sources: [wireSource],
    };
    const sync = service(async (work) => work(managerFor(tables)));
    await sync.syncWithManager(managerFor(tables), {
      definitions: [wireStatus],
      bindings: [wireBinding],
    });
    expect(tables.bindings.find((row) => row.id === 'bind-old')?.enabled).toBe(
      false,
    );
    expect(
      tables.bindings.some(
        (row) =>
          row.enabled === true &&
          row.sourceId === 'src-1' &&
          row.contractId !== 'contract-old',
      ),
    ).toBe(true);
  });

  it('does not write when the synced rows already match', async () => {
    const existing = {
      id: 'contract-wire-status',
      ...wireStatus,
      origin: SeedOrigin.SEED,
    };
    let saves = 0;
    const rows = [existing];
    const repo = memoryRepo(rows);
    const originalSave = repo.save.bind(repo);
    repo.save = async (value: Record<string, unknown>) => {
      saves += 1;
      return originalSave(value);
    };
    const tables = {
      contracts: rows,
      bindings: [
        {
          id: 'bind-wire-status',
          sourceId: 'src-1',
          contractId: 'contract-wire-status',
          enabled: true,
          origin: SeedOrigin.SEED,
          priorityOverride: null,
        },
      ],
      sources: [wireSource],
    };
    const customManager = {
      getRepository(entity: { name: string }) {
        if (entity.name === 'MessageStructureContract') {
          return repo;
        }
        return repositoryFor(tables, entity);
      },
    } as unknown as EntityManager;
    const sync = service(async (work) => work(customManager));
    const stats = await sync.syncWithManager(customManager, {
      definitions: [wireStatus],
      bindings: [wireBinding],
    });
    expect(saves).toBe(0);
    expect(stats.bindingsInserted).toBe(0);
    expect(stats.bindingsUpdated).toBe(0);
  });

  it('counts per definition: inserted, then unchanged, then updated when only its binding changed', async () => {
    const tables = {
      contracts: [] as Array<Record<string, unknown>>,
      bindings: [] as Array<Record<string, unknown>>,
      sources: [wireSource],
    };
    const sync = service(async (work) => work(managerFor(tables)));
    const syncWith = (binding: typeof wireBinding) =>
      sync.syncWithManager(managerFor(tables), {
        definitions: [wireStatus],
        bindings: [binding],
      });

    const first = await syncWith(wireBinding);
    const second = await syncWith(wireBinding);
    const third = await syncWith({ ...wireBinding, priorityOverride: 5 });

    expect(first).toMatchObject({ inserted: 1, updated: 0, unchanged: 0 });
    expect(second).toMatchObject({
      inserted: 0,
      updated: 0,
      unchanged: 1,
      bindingsInserted: 0,
      bindingsUpdated: 0,
    });
    expect(third).toMatchObject({
      inserted: 0,
      updated: 1,
      unchanged: 0,
      bindingsUpdated: 1,
    });
  });

  it('binds an HTTP_API source by its exact external id, not a Telegram source', async () => {
    const tables = {
      contracts: [] as Array<Record<string, unknown>>,
      bindings: [] as Array<Record<string, unknown>>,
      sources: [
        {
          id: 'tg',
          type: SourceType.TELEGRAM,
          externalId: 'arcadia-emergency-wire',
        },
        wireSource,
      ],
    };
    const sync = service(async (work) => work(managerFor(tables)));
    const stats = await sync.syncWithManager(managerFor(tables), {
      definitions: [wireStatus],
      bindings: [wireBinding],
    });
    expect(stats.bindingsInserted).toBe(1);
    expect(tables.bindings).toEqual([
      expect.objectContaining({ sourceId: 'src-1', enabled: true }),
    ]);
  });
});
