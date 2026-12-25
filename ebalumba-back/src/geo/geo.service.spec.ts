import { NotFoundException } from '@nestjs/common';
import { RegionType } from '../common/enums';
import { GeoService, NEAREST_REGION_MAX_DISTANCE_M } from './geo.service';

const LAKESHIRE = 'state-lakeshire';
const LAKESHIRE_HARBOUR = 'community-lakeshire-harbour';

function row(id: string, type: string, parentId: string | null = null) {
  return { id, name: id, type, parent_id: parentId };
}

function queryMock() {
  return jest.fn<Promise<unknown[]>, [string, unknown[]]>();
}

function serviceWith(regions: Record<string, unknown>) {
  return new GeoService(regions as never);
}

describe('GeoService.resolvePoint', () => {
  it('returns the containing community and state', async () => {
    const query = queryMock().mockResolvedValueOnce([
      row(LAKESHIRE, 'STATE'),
      row(LAKESHIRE_HARBOUR, 'COMMUNITY', LAKESHIRE),
    ]);

    const result = await serviceWith({ query }).resolvePoint(44.1, -24.2);

    expect(result).toEqual({
      stateId: LAKESHIRE,
      communityId: LAKESHIRE_HARBOUR,
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([-24.2, 44.1]);
  });

  it('takes the state from the community parent when no state polygon matches', async () => {
    const query = queryMock().mockResolvedValueOnce([
      row(LAKESHIRE_HARBOUR, 'COMMUNITY', LAKESHIRE),
    ]);

    await expect(
      serviceWith({ query }).resolvePoint(44.1, -24.2),
    ).resolves.toEqual({ stateId: LAKESHIRE, communityId: LAKESHIRE_HARBOUR });
  });

  it('falls back to the nearest community centre outside every polygon', async () => {
    const query = queryMock()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row(LAKESHIRE_HARBOUR, 'COMMUNITY', LAKESHIRE)]);

    const result = await serviceWith({ query }).resolvePoint(39.5, -24.2);

    expect(result).toEqual({
      stateId: LAKESHIRE,
      communityId: LAKESHIRE_HARBOUR,
    });
  });

  it('ranks only community centres, ties broken by id', async () => {
    const query = queryMock()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row(LAKESHIRE_HARBOUR, 'COMMUNITY', LAKESHIRE)]);

    await serviceWith({ query }).resolvePoint(39.5, -24.2);

    const [sql] = query.mock.calls[1];
    expect(sql).toContain("type = 'COMMUNITY'");
    expect(sql).toContain('ORDER BY distance ASC, id ASC');
  });

  it('answers 404 for a point farther than the cap from every outline', async () => {
    const nothing = queryMock().mockResolvedValue([]);

    await expect(
      serviceWith({ query: nothing }).resolvePoint(0, 0),
    ).rejects.toBeInstanceOf(NotFoundException);
    const [sql, params] = nothing.mock.calls[1];
    expect(sql).toContain('ST_DWithin');
    expect(params).toEqual([0, 0, NEAREST_REGION_MAX_DISTANCE_M]);
  });
});

describe('GeoService.listChildren', () => {
  function catalogRegions(parent: { id: string; type: RegionType } | null) {
    const qb = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    return {
      qb,
      regions: {
        findOne: jest.fn().mockResolvedValue(parent),
        createQueryBuilder: () => qb,
      },
    };
  }

  it('lists the communities of a state by default', async () => {
    const { qb, regions } = catalogRegions({
      id: LAKESHIRE,
      type: RegionType.STATE,
    });

    await serviceWith(regions).listChildren({ stateId: LAKESHIRE });

    expect(qb.andWhere).toHaveBeenCalledWith('region.type = :type', {
      type: RegionType.COMMUNITY,
    });
    expect(qb.andWhere).toHaveBeenCalledWith('region.parentId = :parentId', {
      parentId: LAKESHIRE,
    });
  });

  it('rejects an unknown id and a region that is not a state with 404', async () => {
    const unknown = catalogRegions(null).regions;
    const community = catalogRegions({
      id: LAKESHIRE_HARBOUR,
      type: RegionType.COMMUNITY,
    }).regions;

    await expect(
      serviceWith(unknown).listChildren({ stateId: 'missing' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      serviceWith(community).listChildren({ stateId: LAKESHIRE_HARBOUR }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
