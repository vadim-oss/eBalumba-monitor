import { AliasKind, SeedOrigin, RegionType } from '../../common/enums';
import { LocationAlias } from '../../geo/entities/location-alias.entity';
import { Region } from '../../geo/entities/region.entity';
import { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { LocationAliasSeed } from './location-alias-seed.loader';
import { LocationAliasSyncService } from './location-alias-sync.service';

function region(overrides: Partial<Region>): Region {
  return {
    id: 'region',
    name: 'Name',
    type: RegionType.COMMUNITY,
    parentId: null,
    code: null,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function alias(overrides: Partial<LocationAlias>): LocationAlias {
  return {
    id: 'alias',
    phrase: 'saltmarsh',
    normalizedPhrase: 'saltmarsh',
    kind: AliasKind.SETTLEMENT,
    regionId: 'community',
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    confidence: 0.9,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

function seed(
  overrides: Partial<LocationAliasSeed> &
    Pick<LocationAliasSeed, 'phrase' | 'regionCode'>,
): LocationAliasSeed {
  return {
    normalizedPhrase: overrides.phrase.toLocaleLowerCase('en'),
    kind: AliasKind.NICKNAME,
    confidence: 0.9,
    settlementPlaceType: null,
    isCommunityCenter: null,
    ...overrides,
  };
}

function createRepos(params: { regions: Region[]; aliases?: LocationAlias[] }) {
  const regionRows = params.regions.map((item) => ({ ...item }));
  const aliasRows = new Map(
    (params.aliases ?? []).map((item) => [item.id, { ...item }]),
  );
  let aliasSeq = aliasRows.size + 1;
  const uniqueError = (
    normalizedPhrase: string,
    regionId: string,
    id: string,
  ) => {
    for (const existing of aliasRows.values()) {
      if (
        existing.id !== id &&
        existing.normalizedPhrase === normalizedPhrase &&
        existing.regionId === regionId
      ) {
        throw new Error(
          `duplicate key value violates unique constraint (normalizedPhrase, regionId)`,
        );
      }
    }
  };

  const regionsRepo = {
    find: jest.fn(async () =>
      regionRows.filter((item) => item.type !== RegionType.SETTLEMENT),
    ),
    save: jest.fn(async () => {
      throw new Error('regions.save must not be called');
    }),
    delete: jest.fn(async () => {
      throw new Error('regions.delete must not be called');
    }),
    update: jest.fn(async () => {
      throw new Error('regions.update must not be called');
    }),
  };

  const aliasesRepo = {
    find: jest.fn(async () => [...aliasRows.values()]),
    create: jest.fn((value: Partial<LocationAlias>) => ({
      id: value.id ?? `alias-${aliasSeq++}`,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSeenAt: null,
      region: undefined as never,
      ...value,
    })),
    save: jest.fn(async (value: LocationAlias | LocationAlias[]) => {
      const items = Array.isArray(value) ? value : [value];
      const saved: LocationAlias[] = [];
      for (const item of items) {
        const id = item.id ?? `alias-${aliasSeq++}`;
        uniqueError(item.normalizedPhrase, item.regionId, id);
        const next = { ...item, id };
        aliasRows.set(id, next);
        saved.push(next);
      }
      return Array.isArray(value) ? saved : saved[0];
    }),
    delete: jest.fn(async (ids: string[]) => {
      for (const id of ids) {
        aliasRows.delete(id);
      }
    }),
  };

  const aliasIndex = {
    invalidate: jest.fn(),
    getSnapshot: jest.fn(),
  } as unknown as LocationAliasIndexService;

  const dataSource = {
    transaction: jest.fn(
      async (
        work: (manager: {
          getRepository: (entity: unknown) => unknown;
        }) => unknown,
      ) =>
        work({
          getRepository: (entity: unknown) => {
            if (entity === Region) {
              return regionsRepo;
            }
            if (entity === LocationAlias) {
              return aliasesRepo;
            }
            throw new Error('unexpected repository');
          },
        }),
    ),
  };

  const service = new LocationAliasSyncService(aliasIndex, dataSource as never);

  return {
    service,
    regionsRepo,
    aliasesRepo,
    aliasRows,
    aliasIndex,
    snapshot: () => [...aliasRows.values()],
  };
}

describe('LocationAliasSyncService', () => {
  const lakeshire = region({
    id: 'state-lakeshire',
    type: RegionType.STATE,
    code: 'LAKESHIRE',
    name: 'Lakeshire',
  });
  const harbour = region({
    id: 'community-harbour',
    type: RegionType.COMMUNITY,
    code: 'LAKESHIRE_HARBOUR',
    name: 'Lakeshire Harbour',
    parentId: lakeshire.id,
  });
  const theLakes = seed({ phrase: 'the Lakes', regionCode: 'LAKESHIRE' });

  it('writes a seeded alias as a confirmed SEED alias of its region', async () => {
    const { service, snapshot } = createRepos({
      regions: [lakeshire, harbour],
    });

    const stats = await service.sync({ seeds: [theLakes] });

    expect(stats).toMatchObject({ inserted: 1, skippedMissingRegion: 0 });
    expect(snapshot()).toEqual([
      expect.objectContaining({
        phrase: 'the Lakes',
        normalizedPhrase: 'the lakes',
        regionId: lakeshire.id,
        source: SeedOrigin.SEED,
        kind: AliasKind.NICKNAME,
      }),
    ]);
  });

  it('is idempotent on a second sync', async () => {
    const { service } = createRepos({ regions: [lakeshire] });

    const first = await service.sync({ seeds: [theLakes] });
    const second = await service.sync({ seeds: [theLakes] });

    expect(first.inserted).toBe(1);
    expect(second).toMatchObject({
      inserted: 0,
      updated: 0,
      unchanged: 1,
    });
  });

  it('writes settlement metadata and fills it on existing aliases', async () => {
    const { service, snapshot } = createRepos({
      regions: [harbour],
      aliases: [
        alias({
          id: 'existing-harbour',
          phrase: 'Lakeshire Harbour',
          normalizedPhrase: 'lakeshire harbour',
          regionId: harbour.id,
          kind: AliasKind.SETTLEMENT,
          confidence: 1,
        }),
      ],
    });

    const stats = await service.sync({
      seeds: [
        seed({
          phrase: 'Lakeshire Harbour',
          regionCode: 'LAKESHIRE_HARBOUR',
          kind: AliasKind.SETTLEMENT,
          confidence: 1,
          settlementPlaceType: 'city',
          isCommunityCenter: true,
        }),
        seed({
          phrase: 'Saltmarsh',
          regionCode: 'LAKESHIRE_HARBOUR',
          kind: AliasKind.SETTLEMENT,
          confidence: 1,
          settlementPlaceType: 'village',
          isCommunityCenter: false,
        }),
      ],
    });

    expect(stats).toMatchObject({
      inserted: 1,
      updated: 1,
      settlementAliases: 2,
    });
    expect(snapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'existing-harbour',
          settlementPlaceType: 'city',
          isCommunityCenter: true,
        }),
        expect.objectContaining({
          normalizedPhrase: 'saltmarsh',
          settlementPlaceType: 'village',
          isCommunityCenter: false,
        }),
      ]),
    );
  });

  it('keeps a SEED alias absent from the seed and counts it unchanged', async () => {
    const stale = alias({
      id: 'stale-seed',
      phrase: 'Lake Land',
      normalizedPhrase: 'lake land',
      regionId: lakeshire.id,
      source: SeedOrigin.SEED,
    });
    const { service, snapshot, aliasesRepo } = createRepos({
      regions: [lakeshire],
      aliases: [stale],
    });

    const stats = await service.sync({ seeds: [theLakes] });

    expect(stats).toMatchObject({ inserted: 1, updated: 0, unchanged: 1 });
    expect(aliasesRepo.delete).not.toHaveBeenCalled();
    expect(snapshot().some((item) => item.id === 'stale-seed')).toBe(true);
  });

  it('rewrites an existing alias with the seed fields without a unique violation', async () => {
    const { service, snapshot } = createRepos({
      regions: [lakeshire],
      aliases: [
        alias({
          id: 'existing-lakes',
          phrase: 'the lakes',
          normalizedPhrase: 'the lakes',
          regionId: lakeshire.id,
          kind: AliasKind.COLLOQUIAL,
          confidence: 0.4,
          source: SeedOrigin.SEED,
        }),
      ],
    });

    const stats = await service.sync({ seeds: [theLakes] });

    expect(stats).toMatchObject({ inserted: 0, updated: 1 });
    expect(snapshot()).toEqual([
      expect.objectContaining({
        id: 'existing-lakes',
        source: SeedOrigin.SEED,
        kind: AliasKind.NICKNAME,
        confidence: 0.9,
      }),
    ]);
  });

  it('does not mutate the regions table', async () => {
    const { service, regionsRepo } = createRepos({ regions: [lakeshire] });

    await service.sync({ seeds: [theLakes] });

    expect(regionsRepo.save).not.toHaveBeenCalled();
    expect(regionsRepo.update).not.toHaveBeenCalled();
    expect(regionsRepo.delete).not.toHaveBeenCalled();
  });

  it('skips seeds whose region code is not in the table', async () => {
    const { service, snapshot } = createRepos({ regions: [lakeshire] });

    const stats = await service.sync({
      seeds: [seed({ phrase: 'the Moors', regionCode: 'HIGHMOOR' })],
    });

    expect(stats).toMatchObject({ inserted: 0, skippedMissingRegion: 1 });
    expect(snapshot()).toEqual([]);
  });
});
