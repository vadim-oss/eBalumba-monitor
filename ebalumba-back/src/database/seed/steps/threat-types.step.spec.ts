import { Repository } from 'typeorm';
import { ThreatType } from '../../../common/enums';
import { ThreatTypeConfig } from '../../../threat/entities/threat-type-config.entity';
import { resolveSeedDir } from '../seed-files';
import { SeedContext } from '../seed-step';
import { loadThreatTypeSeeds } from '../threat-type-seed.loader';
import { ThreatTypesStep } from './threat-types.step';

const CONTEXT: SeedContext = {
  seedDir: resolveSeedDir(),
  displayDir: './seeds',
};
const CATALOG = loadThreatTypeSeeds(CONTEXT.seedDir);

function memoryRepository(rows: ThreatTypeConfig[]) {
  const writes = { saved: 0, removed: 0 };
  const repository = {
    find: async () => rows.map((row) => ({ ...row })),
    create: (value: Partial<ThreatTypeConfig>) => ({ ...value }),
    save: async (values: ThreatTypeConfig[]) => {
      writes.saved += values.length;
      for (const value of values) {
        const index = rows.findIndex((row) => row.id === value.id);
        if (index >= 0) {
          rows[index] = { ...value };
        } else {
          rows.push({ ...value });
        }
      }
      return values;
    },
    remove: async (values: ThreatTypeConfig[]) => {
      writes.removed += values.length;
      for (const value of values) {
        rows.splice(
          rows.findIndex((row) => row.id === value.id),
          1,
        );
      }
      return values;
    },
  };
  return {
    repository: repository as unknown as Repository<ThreatTypeConfig>,
    writes,
  };
}

describe('ThreatTypesStep', () => {
  it('inserts the whole catalogue on an empty table', async () => {
    const rows: ThreatTypeConfig[] = [];
    const { repository } = memoryRepository(rows);

    const result = await new ThreatTypesStep(repository).run(CONTEXT);

    expect(result).toEqual({
      inserted: CATALOG.length,
      updated: 0,
      unchanged: 0,
      deleted: 0,
    });
    expect(rows.map((row) => row.id).sort()).toEqual(
      Object.values(ThreatType).sort(),
    );
  });

  it('maps every seed field onto the row', async () => {
    const rows: ThreatTypeConfig[] = [];
    const { repository } = memoryRepository(rows);

    await new ThreatTypesStep(repository).run(CONTEXT);

    const seed = CATALOG.find((item) => item.type === ThreatType.STORM_TORNADO);
    expect(rows.find((row) => row.id === ThreatType.STORM_TORNADO)).toEqual({
      id: ThreatType.STORM_TORNADO,
      code: 'STORM_TORNADO',
      parent: ThreatType.STORM,
      displayName: seed?.label,
      speechLabel: seed?.speechLabel,
      icon: seed?.icon,
      mapColor: seed?.color,
      defaultSound: seed?.defaultSound,
      defaultTtlMinutes: seed?.ttlMinutes,
      severity: seed?.severity,
    });
  });

  it('reports only unchanged rows and writes nothing on a second run', async () => {
    const rows: ThreatTypeConfig[] = [];
    const { repository, writes } = memoryRepository(rows);
    const step = new ThreatTypesStep(repository);
    await step.run(CONTEXT);
    writes.saved = 0;

    const result = await step.run(CONTEXT);

    expect(result).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: CATALOG.length,
      deleted: 0,
    });
    expect(writes).toEqual({ saved: 0, removed: 0 });
  });

  it('rewrites a drifted row and counts it as updated', async () => {
    const rows: ThreatTypeConfig[] = [];
    const { repository } = memoryRepository(rows);
    const step = new ThreatTypesStep(repository);
    await step.run(CONTEXT);
    const tornado = rows.find((row) => row.id === ThreatType.STORM_TORNADO);
    if (!tornado) {
      throw new Error('tornado row missing');
    }
    tornado.mapColor = '#FFFFFF';

    const result = await step.run(CONTEXT);

    expect(result.updated).toBe(1);
    expect(result.unchanged).toBe(CATALOG.length - 1);
    expect(
      rows.find((row) => row.id === ThreatType.STORM_TORNADO)?.mapColor,
    ).not.toBe('#FFFFFF');
  });

  it('removes rows whose type is not in the catalogue', async () => {
    const rows: ThreatTypeConfig[] = [];
    const { repository } = memoryRepository(rows);
    const step = new ThreatTypesStep(repository);
    await step.run(CONTEXT);
    rows.push({
      ...rows[0],
      id: 'RETIRED' as ThreatType,
      code: 'RETIRED',
    });

    const result = await step.run(CONTEXT);

    expect(result.deleted).toBe(1);
    expect(rows.some((row) => (row.id as string) === 'RETIRED')).toBe(false);
  });

  it('fails before writing when a type has no valid TTL', async () => {
    class BrokenCatalogStep extends ThreatTypesStep {
      protected loadCatalog() {
        return CATALOG.filter((seed) => seed.type !== ThreatType.FLOOD);
      }
    }
    const rows: ThreatTypeConfig[] = [];
    const { repository, writes } = memoryRepository(rows);

    await expect(
      new BrokenCatalogStep(repository).run(CONTEXT),
    ).rejects.toThrow(/FLOOD/);
    expect(writes).toEqual({ saved: 0, removed: 0 });
  });
});
