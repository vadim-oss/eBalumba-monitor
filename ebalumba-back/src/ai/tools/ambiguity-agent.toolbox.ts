import { Injectable } from '@nestjs/common';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { AgentToolContext, ReadOnlyAgentTool } from './agent-tool';
import { FindSettlementTool } from './find-settlement.tool';
import { GetActiveEventsTool } from './get-active-events.tool';
import { GetRecentSourceMessagesTool } from './get-recent-source-messages.tool';
import { GetRegionHierarchyTool } from './get-region-hierarchy.tool';
import { GetSourceProfileTool } from './get-source-profile.tool';
import { SearchLocationAliasesTool } from './search-location-aliases.tool';

/** Builds the LangChain tools of one agent run. */
export interface AgentToolSource {
  toolsFor(context: AgentToolContext): StructuredToolInterface[];
}

/**
 * The six read-only tools of the ambiguity agent. None of them writes: the
 * agent can look things up, but only its final structured answer (checked
 * against the candidate allowlist) changes the message's location.
 */
@Injectable()
export class AmbiguityAgentToolbox implements AgentToolSource {
  private readonly tools: readonly ReadOnlyAgentTool[];

  constructor(
    findSettlement: FindSettlementTool,
    searchLocationAliases: SearchLocationAliasesTool,
    getRegionHierarchy: GetRegionHierarchyTool,
    getRecentSourceMessages: GetRecentSourceMessagesTool,
    getSourceProfile: GetSourceProfileTool,
    getActiveEvents: GetActiveEventsTool,
  ) {
    this.tools = [
      findSettlement,
      searchLocationAliases,
      getRegionHierarchy,
      getRecentSourceMessages,
      getSourceProfile,
      getActiveEvents,
    ];
  }

  get names(): string[] {
    return this.tools.map((item) => item.name);
  }

  toolsFor(context: AgentToolContext): StructuredToolInterface[] {
    return this.tools.map((item) => item.asTool(context));
  }
}
