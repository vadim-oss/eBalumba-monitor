import type { Repository } from 'typeorm';
import { SourceType } from '../../common/enums';
import type { Region } from '../../geo/entities/region.entity';
import type { Source } from '../../source/entities/source.entity';
import type { SourceService } from '../../source/source.service';
import { GetSourceProfileTool } from './get-source-profile.tool';
import { WESTHAVEN, regionFinder } from './testing/region-fixtures';

const CONTEXT = {
  rawMessageId: 'raw-1',
  sourceId: 'source-1',
  publishedAt: new Date('2026-10-01T12:00:00Z'),
};

function toolWith(source: Partial<Source> | null) {
  const findById = jest.fn(async (id: string) => {
    void id;
    return source;
  });
  const tool = new GetSourceProfileTool(
    { findById } as unknown as SourceService,
    { find: regionFinder() } as unknown as Repository<Region>,
  );
  return { tool, findById };
}

describe('GetSourceProfileTool', () => {
  it('describes the context source with its default region', async () => {
    const { tool, findById } = toolWith({
      name: 'Westhaven Watch',
      externalId: 'westhaven-watch',
      type: SourceType.DATASET,
      isOfficial: false,
      trustWeight: 0.6,
      defaultRegionId: WESTHAVEN.id,
    });

    await expect(tool.execute(CONTEXT)).resolves.toEqual({
      name: 'Westhaven Watch',
      externalId: 'westhaven-watch',
      type: SourceType.DATASET,
      isOfficial: false,
      trustWeight: 0.6,
      defaultRegion: expect.objectContaining({
        regionId: WESTHAVEN.id,
        name: 'Westhaven',
        stateName: 'Westhaven',
      }) as unknown,
    });
    expect(findById).toHaveBeenCalledWith('source-1');
  });

  it('returns null for an unknown source', async () => {
    await expect(toolWith(null).tool.execute(CONTEXT)).resolves.toBeNull();
  });

  it('has no default region when the source has none', async () => {
    const { tool } = toolWith({
      name: 'Wire',
      externalId: null,
      type: SourceType.DATASET,
      isOfficial: true,
      trustWeight: 0.95,
      defaultRegionId: null,
    });
    await expect(tool.execute(CONTEXT)).resolves.toMatchObject({
      defaultRegion: null,
    });
    await expect(tool.asTool(CONTEXT).invoke({})).resolves.toContain('"Wire"');
  });
});
