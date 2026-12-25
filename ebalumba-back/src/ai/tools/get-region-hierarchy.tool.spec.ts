import type { Repository } from 'typeorm';
import type { Region } from '../../geo/entities/region.entity';
import {
  GetRegionHierarchyInput,
  GetRegionHierarchyTool,
} from './get-region-hierarchy.tool';
import { WESTMOOR, regionFinder } from './testing/region-fixtures';

function hierarchyTool(): GetRegionHierarchyTool {
  return new GetRegionHierarchyTool({
    find: regionFinder(),
  } as unknown as Repository<Region>);
}

describe('GetRegionHierarchyTool', () => {
  it('returns the region first and the country last', async () => {
    const chain = await hierarchyTool().execute({ regionId: WESTMOOR.id });
    expect(chain.map((level) => [level.name, level.type])).toEqual([
      ['Westmoor', 'COMMUNITY'],
      ['Westmoor District', 'DISTRICT'],
      ['Westhaven', 'STATE'],
      ['Arcadia', 'COUNTRY'],
    ]);
  });

  it('returns an empty chain for an unknown region', async () => {
    await expect(
      hierarchyTool().execute({
        regionId: '00000000-0000-4000-8000-000000000000',
      }),
    ).resolves.toEqual([]);
  });

  it('accepts only a UUID', () => {
    expect(
      GetRegionHierarchyInput.safeParse({ regionId: 'WESTMOOR' }).success,
    ).toBe(false);
    expect(hierarchyTool().asTool().name).toBe('get_region_hierarchy');
  });
});
