import { RegionType } from '../../common/enums';
import { Region } from '../entities/region.entity';
import { toPublicRegion, toRegionCatalogResponse } from './region-catalog.dto';

function region(partial: Partial<Region>): Region {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Southport',
    type: RegionType.STATE,
    parentId: null,
    code: 'SOUTHPORT',
    officialRegionCode: '18',
    districtName: null,
    threatCoverageParentId: null,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-25.8, 40.4],
          [-23.4, 40.4],
          [-23.4, 42.0],
          [-25.8, 40.4],
        ],
      ],
    },
    center: { type: 'Point', coordinates: [-24.6, 41.2] },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-09-02T12:00:00.000Z'),
    ...partial,
  };
}

describe('region catalog mapper', () => {
  it('exposes officialRegionCode separately from local UUID', () => {
    const dto = toPublicRegion(region({}), true);
    expect(dto.id).toBe('11111111-1111-1111-1111-111111111111');
    expect(dto.officialRegionCode).toBe('18');
    expect(dto.geometry?.type).toBe('Polygon');
  });

  it('exposes the threat coverage parent', () => {
    expect(
      toPublicRegion(region({ threatCoverageParentId: 'lakeshire' }), false)
        .threatCoverageParentId,
    ).toBe('lakeshire');
    expect(toPublicRegion(region({}), false).threatCoverageParentId).toBeNull();
  });

  it('exposes the community centre only for communities', () => {
    expect(
      toPublicRegion(
        region({
          type: RegionType.COMMUNITY,
          name: 'Port Aldin',
          centerName: 'Port Aldin',
        }),
        false,
      ).centerName,
    ).toBe('Port Aldin');
    expect(
      toPublicRegion(region({ type: RegionType.COMMUNITY }), false).centerName,
    ).toBeNull();
    expect(
      toPublicRegion(region({ centerName: 'Port Aldin' }), false).centerName,
    ).toBeNull();
  });

  it('omits geometry unless requested', () => {
    const dto = toPublicRegion(region({}), false);
    expect(dto.geometry).toBeUndefined();
  });

  it('uses latest updatedAt as catalog version', () => {
    const catalog = toRegionCatalogResponse(
      [
        region({ updatedAt: new Date('2026-08-01T00:00:00.000Z') }),
        region({
          id: '22222222-2222-2222-2222-222222222222',
          updatedAt: new Date('2026-09-02T15:00:00.000Z'),
        }),
      ],
      false,
    );
    expect(catalog.version).toBe('2026-09-02T15:00:00.000Z;v5');
    expect(catalog.updatedAt).toBe('2026-09-02T15:00:00.000Z');
    expect(catalog.items).toHaveLength(2);
  });

  it('returns an empty catalog for states without communities', () => {
    const catalog = toRegionCatalogResponse([], true);
    expect(catalog.items).toEqual([]);
  });
});
