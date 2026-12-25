import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { tool } from '@langchain/core/tools';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { Region } from '../../geo/entities/region.entity';
import { SourceService } from '../../source/source.service';
import {
  toolResult,
  type AgentToolContext,
  type ReadOnlyAgentTool,
} from './agent-tool';
import { summarizeRegions, type RegionSummary } from './region-summary';

const GetSourceProfileInput = z.object({});

export interface SourceProfile {
  name: string;
  externalId: string | null;
  type: string;
  isOfficial: boolean;
  trustWeight: number;
  /** The area the source usually reports about, or null. */
  defaultRegion: RegionSummary | null;
}

/**
 * `get_source_profile`: who sent the current message: kind, trust weight and
 * the default region it usually reports about. The source comes from the run
 * context.
 */
@Injectable()
export class GetSourceProfileTool implements ReadOnlyAgentTool {
  readonly name = 'get_source_profile';
  readonly description =
    'Return the profile of the source that sent the current message: its kind, whether it is official, its trust weight and the default region it usually reports about.';

  constructor(
    private readonly sources: SourceService,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async execute(context: AgentToolContext): Promise<SourceProfile | null> {
    const source = await this.sources.findById(context.sourceId);
    if (!source) {
      return null;
    }
    const defaultRegion = source.defaultRegionId
      ? ((await summarizeRegions(this.regions, [source.defaultRegionId])).get(
          source.defaultRegionId,
        ) ?? null)
      : null;
    return {
      name: source.name,
      externalId: source.externalId,
      type: source.type,
      isOfficial: source.isOfficial,
      trustWeight: source.trustWeight,
      defaultRegion,
    };
  }

  asTool(context: AgentToolContext) {
    return tool(async () => toolResult(await this.execute(context)), {
      name: this.name,
      description: this.description,
      schema: GetSourceProfileInput,
    });
  }
}
