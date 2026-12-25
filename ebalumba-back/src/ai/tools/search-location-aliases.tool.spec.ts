import type { Repository } from 'typeorm';
import { AliasKind } from '../../common/enums';
import type { LocationAlias } from '../../geo/entities/location-alias.entity';
import type { Region } from '../../geo/entities/region.entity';
import { SearchLocationAliasesTool } from './search-location-aliases.tool';
import { WESTHAVEN, regionFinder } from './testing/region-fixtures';

interface FindCall {
  take: number;
}

function toolWith(rows: Partial<LocationAlias>[]) {
  const aliasFind = jest.fn(async (options: FindCall) => {
    void options;
    return rows;
  });
  const tool = new SearchLocationAliasesTool(
    { find: aliasFind } as unknown as Repository<LocationAlias>,
    { find: regionFinder() } as unknown as Repository<Region>,
  );
  return { tool, aliasFind };
}

describe('SearchLocationAliasesTool', () => {
  it('returns confirmed aliases with the region they point to', async () => {
    const { tool, aliasFind } = toolWith([
      {
        phrase: 'the West',
        kind: AliasKind.NICKNAME,
        regionId: WESTHAVEN.id,
        scopeStateName: null,
      },
    ]);

    await expect(tool.execute({ phrase: 'west' })).resolves.toEqual([
      {
        phrase: 'the West',
        kind: AliasKind.NICKNAME,
        regionId: WESTHAVEN.id,
        regionName: 'Westhaven',
        regionType: 'STATE',
        districtName: null,
        stateName: 'Westhaven',
        scopeStateName: null,
      },
    ]);
    const [call] = aliasFind.mock.calls[0];
    expect(call.take).toBe(10);
  });

  it('drops an alias whose region does not exist', async () => {
    const { tool } = toolWith([
      { phrase: 'Gone', kind: AliasKind.NAME, regionId: 'missing' },
    ]);
    await expect(tool.execute({ phrase: 'gone' })).resolves.toEqual([]);
    expect(tool.asTool().name).toBe('search_location_aliases');
  });
});
