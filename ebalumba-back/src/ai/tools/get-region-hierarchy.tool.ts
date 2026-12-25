import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { tool } from '@langchain/core/tools';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { Region } from '../../geo/entities/region.entity';
import { toolResult, type ReadOnlyAgentTool } from './agent-tool';
import { ancestry, loadRegionsWithAncestors } from './region-summary';

export const GetRegionHierarchyInput = z.object({
  regionId: z.uuid().describe('Region id, e.g. a candidate regionId.'),
});
export type GetRegionHierarchyInput = z.infer<typeof GetRegionHierarchyInput>;

export interface RegionHierarchyLevel {
  regionId: string;
  code: string | null;
  name: string;
  type: string;
}

/**
 * `get_region_hierarchy`: the region and its administrative parents along
 * `parent_id`, the region first and the country last. An unknown id gives an
 * empty list.
 */
@Injectable()
export class GetRegionHierarchyTool implements ReadOnlyAgentTool {
  readonly name = 'get_region_hierarchy';
  readonly description =
    'Return the administrative chain of a region: the region itself, then its community, district, state and country.';

  constructor(
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async execute(
    input: GetRegionHierarchyInput,
  ): Promise<RegionHierarchyLevel[]> {
    const loaded = await loadRegionsWithAncestors(this.regions, [
      input.regionId,
    ]);
    const region = loaded.get(input.regionId);
    if (!region) {
      return [];
    }
    return ancestry(region, loaded).map((item) => ({
      regionId: item.id,
      code: item.code,
      name: item.name,
      type: item.type,
    }));
  }

  asTool() {
    return tool(async (input) => toolResult(await this.execute(input)), {
      name: this.name,
      description: this.description,
      schema: GetRegionHierarchyInput,
    });
  }
}
