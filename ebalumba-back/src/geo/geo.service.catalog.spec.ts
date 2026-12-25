import { RegionType } from '../common/enums';
import { GeoService } from './geo.service';

describe('GeoService.listCatalog', () => {
  it('selects the community centre in the catalog without geometry', async () => {
    const qb = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getMany: jest.fn(async () => [
        {
          id: 'c1',
          name: 'Port Aldin',
          type: RegionType.COMMUNITY,
          parentId: 's1',
          code: null,
          officialRegionCode: null,
          threatCoverageParentId: null,
          centerName: 'Port Aldin',
          center: null,
          updatedAt: new Date('2026-10-06T00:00:00.000Z'),
        },
      ]),
    };
    const service = new GeoService({ createQueryBuilder: () => qb } as never);

    const catalog = await service.listCatalog({ type: RegionType.COMMUNITY });

    expect(qb.select).toHaveBeenCalledWith(
      expect.arrayContaining(['region.centerName']),
    );
    expect(catalog.items[0]?.centerName).toBe('Port Aldin');
  });
});
