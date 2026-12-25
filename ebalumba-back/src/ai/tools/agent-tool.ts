import type { StructuredToolInterface } from '@langchain/core/tools';

/**
 * Trusted facts about the message the agent works on. Tools take them from
 * here, never from model arguments, so a model cannot point a tool at
 * another source's data.
 */
export interface AgentToolContext {
  rawMessageId: string;
  sourceId: string;
  /** Publication time of the message; tools only look at earlier messages. */
  publishedAt: Date;
}

/**
 * One read-only tool of the ambiguity agent: `execute` holds the query (unit
 * tested on its own), `asTool` wraps it as a LangChain tool bound to the run
 * context. Results are compact JSON so they fit the model context.
 */
export interface ReadOnlyAgentTool {
  readonly name: string;
  asTool(context: AgentToolContext): StructuredToolInterface;
}

/** Most rows one tool call returns. */
export const AGENT_TOOL_MAX_ROWS = 10;

/** Serialises a tool result for the model. */
export function toolResult(value: unknown): string {
  return JSON.stringify(value);
}

/** Escapes `%`, `_` and `\` for a `LIKE`/`ILIKE` pattern. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** `%value%` with the value escaped. */
export function containsPattern(value: string): string {
  return `%${escapeLikePattern(value.trim())}%`;
}
