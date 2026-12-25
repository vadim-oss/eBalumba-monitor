import type { StructuredToolInterface } from '@langchain/core/tools';
import type { AgentToolContext } from './agent-tool';
import { AmbiguityAgentToolbox } from './ambiguity-agent.toolbox';
import { containsPattern, escapeLikePattern, toolResult } from './agent-tool';

const TOOL_NAMES = [
  'find_settlement',
  'search_location_aliases',
  'get_region_hierarchy',
  'get_recent_source_messages',
  'get_source_profile',
  'get_active_events',
];

function stubTool(name: string) {
  return {
    name,
    asTool: jest.fn(
      (context: AgentToolContext) =>
        ({ name, context }) as unknown as StructuredToolInterface,
    ),
  };
}

describe('AmbiguityAgentToolbox', () => {
  it('binds all six read-only tools to the run context', () => {
    const tools = TOOL_NAMES.map(stubTool);
    const [find, search, hierarchy, recent, profile, events] = tools;
    const toolbox = new AmbiguityAgentToolbox(
      find as never,
      search as never,
      hierarchy as never,
      recent as never,
      profile as never,
      events as never,
    );
    const context = {
      rawMessageId: 'raw-1',
      sourceId: 'source-1',
      publishedAt: new Date('2026-10-01T12:00:00Z'),
    };

    expect(toolbox.names).toEqual(TOOL_NAMES);
    expect(toolbox.toolsFor(context).map((item) => item.name)).toEqual(
      TOOL_NAMES,
    );
    for (const item of tools) {
      expect(item.asTool).toHaveBeenCalledWith(context);
    }
  });
});

describe('agent tool helpers', () => {
  it('escapes LIKE wildcards and the escape character', () => {
    expect(escapeLikePattern('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
    expect(containsPattern('  Millbrook ')).toBe('%Millbrook%');
  });

  it('serialises results as JSON', () => {
    expect(toolResult([{ a: 1 }])).toBe('[{"a":1}]');
  });
});
