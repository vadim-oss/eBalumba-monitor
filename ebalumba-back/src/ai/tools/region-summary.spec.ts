import { RegionType } from '../../common/enums';
import { summarizeRegions } from './region-summary';
import { WESTHAVEN, WESTMOOR, regionFinder } from './testing/region-fixtures';

describe('summarizeRegions', () => {
  it('names the district and state of a community, one query per level', async () => {
    const find = jest.fn(regionFinder());
    const summaries = await summarizeRegions({ find }, [WESTMOOR.id]);

    expect(summaries.get(WESTMOOR.id)).toEqual({
      regionId: WESTMOOR.id,
      code: 'WESTMOOR',
      name: 'Westmoor',
      type: RegionType.COMMUNITY,
      districtName: 'Westmoor District',
      stateName: 'Westhaven',
    });
    expect(find).toHaveBeenCalledTimes(4);
  });

  it('gives a state its own name and no district', async () => {
    const summaries = await summarizeRegions({ find: regionFinder() }, [
      WESTHAVEN.id,
    ]);
    expect(summaries.get(WESTHAVEN.id)).toMatchObject({
      stateName: 'Westhaven',
      districtName: null,
    });
  });

  it('leaves unknown ids out', async () => {
    const summaries = await summarizeRegions({ find: regionFinder() }, [
      '00000000-0000-4000-8000-000000000000',
    ]);
    expect(summaries.size).toBe(0);
  });
});
