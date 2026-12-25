import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { tool } from '@langchain/core/tools';
import { ILike, Repository } from 'typeorm';
import { z } from 'zod';
import { LocationAlias } from '../../geo/entities/location-alias.entity';
import { Region } from '../../geo/entities/region.entity';
import {
  AGENT_TOOL_MAX_ROWS,
  containsPattern,
  toolResult,
  type ReadOnlyAgentTool,
} from './agent-tool';
import { summarizeRegions } from './region-summary';

const SearchLocationAliasesInput = z.object({
  phrase: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .describe('Alias text to look up, e.g. a nickname or abbreviation.'),
});
type SearchLocationAliasesInput = z.infer<typeof SearchLocationAliasesInput>;

export interface AliasMatch {
  phrase: string;
  kind: string;
  regionId: string;
  regionName: string;
  regionType: string;
  districtName: string | null;
  stateName: string | null;
  /** The state the alias is limited to, when it is scoped. */
  scopeStateName: string | null;
}

/**
 * `search_location_aliases`: seeded aliases (names, nicknames,
 * abbreviations, misspellings) containing the phrase, with the region each
 * one points to.
 */
@Injectable()
export class SearchLocationAliasesTool implements ReadOnlyAgentTool {
  readonly name = 'search_location_aliases';
  readonly description =
    'Search confirmed location aliases (names, nicknames, abbreviations, common misspellings) containing the phrase. Returns the region each alias points to with its district and state.';

  constructor(
    @InjectRepository(LocationAlias)
    private readonly aliases: Repository<LocationAlias>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async execute(input: SearchLocationAliasesInput): Promise<AliasMatch[]> {
    const rows = await this.aliases.find({
      where: {
        phrase: ILike(containsPattern(input.phrase)),
      },
      order: { phrase: 'ASC' },
      take: AGENT_TOOL_MAX_ROWS,
    });
    const summaries = await summarizeRegions(
      this.regions,
      rows.map((row) => row.regionId),
    );
    return rows.flatMap((row) => {
      const region = summaries.get(row.regionId);
      return region
        ? [
            {
              phrase: row.phrase,
              kind: row.kind,
              regionId: region.regionId,
              regionName: region.name,
              regionType: region.type,
              districtName: region.districtName,
              stateName: region.stateName,
              scopeStateName: row.scopeStateName,
            },
          ]
        : [];
    });
  }

  asTool() {
    return tool(async (input) => toolResult(await this.execute(input)), {
      name: this.name,
      description: this.description,
      schema: SearchLocationAliasesInput,
    });
  }
}
