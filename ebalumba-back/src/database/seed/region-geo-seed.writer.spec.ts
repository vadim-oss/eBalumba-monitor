import { RegionType } from '../../common/enums';
import { Region } from '../../geo/entities/region.entity';
import { parseRegionGeoSeed } from './parsers/region-geo.parser';
import { loadRegionSeedFeatures } from './region-geo-seed.loader';
import { RegionGeoSeedWriter, sameGeoJson } from './region-geo-seed.writer';

/** In-memory `regions` repository: rows keyed by id, ids assigned on save. */
function createRegionsRepo() {
  const rows = new Map<string, Region>();
  let seq = 0;
  const repo = {
    rows,
    find: jest.fn(async () => [...rows.values()].map((row) => ({ ...row }))),
    create: jest.fn((value: Partial<Region>) => ({ ...value }) as Region),
    save: jest.fn(async (items: Region[]) =>
      items.map((item) => {
        const saved = { ...item, id: item.id ?? `region-${++seq}` };
        rows.set(saved.id, saved);
        return { ...saved };
      }),
    ),
  };
  return repo;
}

describe('RegionGeoSeedWriter', () => {
  const parsed = parseRegionGeoSeed(loadRegionSeedFeatures()!);

  it('writes the area regions with parents, districts and coverage parents', async () => {
    const repo = createRegionsRepo();
    const writer = new RegionGeoSeedWriter(repo as never);

    const stats = await writer.write(parsed);

    expect(stats).toEqual({ inserted: 92, updated: 0, unchanged: 0 });
    const byCode = new Map(
      [...repo.rows.values()].map((row) => [row.code, row]),
    );
    const lakeshire = byCode.get('LAKESHIRE')!;
    const harbour = byCode.get('LAKESHIRE_HARBOUR')!;
    expect(harbour).toMatchObject({
      type: RegionType.COMMUNITY,
      parentId: lakeshire.id,
      districtId: byCode.get('LAKESHIRE_HARBOUR_DISTRICT')!.id,
      officialRegionCode: 'LAKESHIRE_HARBOUR',
    });
    expect(byCode.get('LAKESHIRE_HARBOUR_DISTRICT')!.parentId).toBe(
      lakeshire.id,
    );
    expect(byCode.get('ARCADIA_CITY')!.threatCoverageParentId).toBe(
      lakeshire.id,
    );
    expect(byCode.get('ARCADIA')!.parentId).toBeNull();
  });

  it('changes nothing on a second run with the same seed', async () => {
    const repo = createRegionsRepo();
    const writer = new RegionGeoSeedWriter(repo as never);
    await writer.write(parsed);
    repo.save.mockClear();

    const stats = await writer.write(parsed);

    expect(stats).toEqual({ inserted: 0, updated: 0, unchanged: 92 });
    expect(repo.save.mock.calls.filter(([items]) => items.length > 0)).toEqual(
      [],
    );
  });

  it('updates a region whose seed changed and keeps its id', async () => {
    const repo = createRegionsRepo();
    const writer = new RegionGeoSeedWriter(repo as never);
    await writer.write(parsed);
    const before = [...repo.rows.values()].find(
      (row) => row.code === 'RIVERTON',
    )!;

    const renamed = {
      ...parsed,
      regions: parsed.regions.map((region) =>
        region.code === 'RIVERTON'
          ? { ...region, name: 'Riverton Vale' }
          : region,
      ),
    };
    const stats = await writer.write(renamed);

    expect(stats).toMatchObject({ inserted: 0, updated: 1 });
    expect(repo.rows.get(before.id)).toMatchObject({ name: 'Riverton Vale' });
  });

  it('treats coordinates PostGIS rounded to nine decimals as unchanged', async () => {
    const repo = createRegionsRepo();
    const writer = new RegionGeoSeedWriter(repo as never);
    await writer.write(parsed);
    for (const row of repo.rows.values()) {
      row.center = row.center && {
        ...row.center,
        coordinates: row.center.coordinates.map(
          (value) => Math.round(value * 1e9) / 1e9 + 1e-12,
        ) as [number, number],
      };
    }

    const stats = await writer.write(parsed);

    expect(stats.updated).toBe(0);
  });
});

describe('sameGeoJson', () => {
  it('compares shapes exactly and coordinates within the PostGIS rounding', () => {
    const point = { type: 'Point', coordinates: [-27.562490000000004, 46.9] };
    expect(
      sameGeoJson(point, { type: 'Point', coordinates: [-27.56249, 46.9] }),
    ).toBe(true);
    expect(
      sameGeoJson(point, { type: 'Point', coordinates: [-27.5625, 46.9] }),
    ).toBe(false);
    expect(sameGeoJson(point, { type: 'Polygon', coordinates: [] })).toBe(
      false,
    );
    expect(sameGeoJson(null, null)).toBe(true);
    expect(sameGeoJson(point, null)).toBe(false);
  });
});
