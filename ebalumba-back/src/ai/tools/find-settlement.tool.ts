import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { tool } from '@langchain/core/tools';
import { ILike, Repository } from 'typeorm';
import { z } from 'zod';
import { AliasKind, RegionType } from '../../common/enums';
import { LocationAlias } from '../../geo/entities/location-alias.entity';
import { Region } from '../../geo/entities/region.entity';
import {
  AGENT_TOOL_MAX_ROWS,
  containsPattern,
  toolResult,
  type ReadOnlyAgentTool,
} from './agent-tool';
import { summarizeRegions } from './region-summary';

export const FindSettlementInput = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .describe('Settlement or community name, or a part of it.'),
});
export type FindSettlementInput = z.infer<typeof FindSettlementInput>;

export interface SettlementMatch {
  name: string;
  /** `settlement` (a place inside a community) or `community`. */
  match: 'settlement' | 'community';
  settlementKind: string | null;
  isCommunityCenter: boolean | null;
  /** The region id a resolution would use. */
  communityId: string;
  communityName: string;
  districtName: string | null;
  stateName: string | null;
}

/**
 * `find_settlement`: places whose name contains the text. Settlements are not
 * regions of their own; each is a seeded SETTLEMENT alias of its
 * community, so a match reports the community a resolution would use.
 */
@Injectable()
export class FindSettlementTool implements ReadOnlyAgentTool {
  readonly name = 'find_settlement';
  readonly description =
    'Find settlements and communities whose name contains the given text. Returns the community id, settlement kind (city, town, village), whether it is the community centre, and the district and state.';

  constructor(
    @InjectRepository(LocationAlias)
    private readonly aliases: Repository<LocationAlias>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async execute(input: FindSettlementInput): Promise<SettlementMatch[]> {
    const pattern = ILike(containsPattern(input.name));
    const [settlements, communities] = await Promise.all([
      this.aliases.find({
        where: {
          phrase: pattern,
          kind: AliasKind.SETTLEMENT,
        },
        order: { phrase: 'ASC' },
        take: AGENT_TOOL_MAX_ROWS,
      }),
      this.regions.find({
        where: { name: pattern, type: RegionType.COMMUNITY },
        order: { name: 'ASC' },
        take: AGENT_TOOL_MAX_ROWS,
      }),
    ]);
    const summaries = await summarizeRegions(this.regions, [
      ...settlements.map((alias) => alias.regionId),
      ...communities.map((region) => region.id),
    ]);
    const settlementMatches = settlements.flatMap((alias) => {
      const community = summaries.get(alias.regionId);
      return community
        ? [
            {
              name: alias.phrase,
              match: 'settlement' as const,
              settlementKind: alias.settlementPlaceType ?? null,
              isCommunityCenter: alias.isCommunityCenter ?? null,
              communityId: community.regionId,
              communityName: community.name,
              districtName: community.districtName,
              stateName: community.stateName,
            },
          ]
        : [];
    });
    const communityMatches = communities.flatMap((region) => {
      const community = summaries.get(region.id);
      return community
        ? [
            {
              name: region.name,
              match: 'community' as const,
              settlementKind: region.centerPlaceType ?? null,
              isCommunityCenter: null,
              communityId: community.regionId,
              communityName: community.name,
              districtName: community.districtName,
              stateName: community.stateName,
            },
          ]
        : [];
    });
    return interleave(settlementMatches, communityMatches).slice(
      0,
      AGENT_TOOL_MAX_ROWS,
    );
  }

  asTool() {
    return tool(async (input) => toolResult(await this.execute(input)), {
      name: this.name,
      description: this.description,
      schema: FindSettlementInput,
    });
  }
}

/**
 * Alternates settlement and community matches (each list in name order), so
 * a name with many settlement hits cannot push every community match past
 * the row limit.
 */
function interleave(
  settlements: SettlementMatch[],
  communities: SettlementMatch[],
): SettlementMatch[] {
  const merged: SettlementMatch[] = [];
  for (
    let index = 0;
    index < Math.max(settlements.length, communities.length);
    index += 1
  ) {
    if (index < settlements.length) {
      merged.push(settlements[index]);
    }
    if (index < communities.length) {
      merged.push(communities[index]);
    }
  }
  return merged;
}
