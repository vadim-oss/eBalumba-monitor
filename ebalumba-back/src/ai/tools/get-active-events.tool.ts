import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { tool } from '@langchain/core/tools';
import { Repository } from 'typeorm';
import { z } from 'zod';
import { Region } from '../../geo/entities/region.entity';
import type { ThreatEvent } from '../../threat/entities/threat-event.entity';
import { ThreatService } from '../../threat/threat.service';
import {
  AGENT_TOOL_MAX_ROWS,
  toolResult,
  type AgentToolContext,
  type ReadOnlyAgentTool,
} from './agent-tool';
import { summarizeRegions } from './region-summary';

export const GetActiveEventsInput = z.object({
  regionIds: z
    .array(z.uuid())
    .max(AGENT_TOOL_MAX_ROWS)
    .optional()
    .describe(
      'Community or state ids to filter by (e.g. candidate regionIds). Empty or missing returns the newest events active anywhere.',
    ),
});
export type GetActiveEventsInput = z.infer<typeof GetActiveEventsInput>;

export interface ActiveEventSummary {
  threatType: string;
  scope: string;
  stateName: string | null;
  districtName: string | null;
  communityName: string | null;
  communityId: string | null;
  movementDirection: string | null;
  startedAt: string;
  lastEvidenceAt: string;
}

/**
 * `get_active_events`: hazard events that were active when the message was
 * published (started by then, not ended by then; the time comes from the run
 * context, not the model), newest evidence first, in the given regions
 * (community, state or country scope; the same region filter as the public
 * `threats/current` endpoint). An ongoing event near one candidate is a
 * plausibility signal for a follow-up message.
 */
@Injectable()
export class GetActiveEventsTool implements ReadOnlyAgentTool {
  readonly name = 'get_active_events';
  readonly description =
    'Return hazard events that were active when the message was published, newest first, optionally only those in the given community or state ids. An active event near one candidate makes that candidate more plausible for a follow-up report.';

  constructor(
    private readonly threats: ThreatService,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async execute(
    input: GetActiveEventsInput,
    context: Pick<AgentToolContext, 'publishedAt'>,
  ): Promise<ActiveEventSummary[]> {
    const events = (
      await this.threats.findActiveAt(
        input.regionIds ?? [],
        context.publishedAt,
      )
    ).slice(0, AGENT_TOOL_MAX_ROWS);
    const names = await summarizeRegions(
      this.regions,
      events.flatMap((event) => regionIdsOf(event)),
    );
    const nameOf = (id: string | null) =>
      id ? (names.get(id)?.name ?? null) : null;
    return events.map((event) => ({
      threatType: event.threatType,
      scope: event.scopeType,
      stateName: nameOf(event.stateId),
      districtName: nameOf(event.districtId),
      communityName: nameOf(event.communityId),
      communityId: event.communityId,
      movementDirection: event.movementDirection,
      startedAt: new Date(event.startedAt).toISOString(),
      lastEvidenceAt: new Date(event.lastEvidenceAt).toISOString(),
    }));
  }

  asTool(context: AgentToolContext) {
    return tool(
      async (input) => toolResult(await this.execute(input, context)),
      {
        name: this.name,
        description: this.description,
        schema: GetActiveEventsInput,
      },
    );
  }
}

function regionIdsOf(event: ThreatEvent): string[] {
  return [event.stateId, event.districtId, event.communityId].filter(
    (id): id is string => id != null,
  );
}
