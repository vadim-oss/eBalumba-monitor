import type { z } from 'zod';
import { LocationMentionRole, ThreatType } from '../../../common/enums';
import type {
  StructureParseLocation,
  StructureParser,
  StructureParserInput,
} from '../structure-parse.types';
import { RouteListConfigSchema } from '../parser-config.schema';
import type { MatchContext, TemplateMatch } from '../template-match';
import {
  firstSlot,
  locationsFromSlots,
  sectionOf,
  splitNonEmptyLines,
  unmatchedResult,
  unconsumedOf,
  type TextSpan,
} from '../engine-helpers';
import type { ResolvedClaim } from '../../../ai/schemas/resolved-claim.schema';
import {
  completeTargetClaim,
  firstTemplateMatch,
  mappedThreatOf,
  parseEngineConfig,
  slotSummary,
  slotsOf,
  templateContextOf,
} from './engine-common';

type RouteListConfig = z.output<typeof RouteListConfigSchema>;

interface RouteLinesOutcome {
  lineMatches: TemplateMatch[];
  claims: ResolvedClaim[];
  diagnostics: string[];
  allHaveTarget: boolean;
}

/** Matches every line; null when any line misses all templates. */
function parseRouteLines(
  text: string,
  lines: TextSpan[],
  config: RouteListConfig,
  ctx: MatchContext,
): RouteLinesOutcome | null {
  const outcome: RouteLinesOutcome = {
    lineMatches: [],
    claims: [],
    diagnostics: ['matched_route_list'],
    allHaveTarget: true,
  };
  for (const line of lines) {
    const match = firstTemplateMatch(text, line, config.lineTemplates, ctx);
    if (!match) {
      return null;
    }
    outcome.lineMatches.push(match);
    const target = firstSlot(match, 'TARGET')?.mention;
    const mapped = mappedThreatOf(match, config.defaultAction);
    if (
      !target?.resolvedHit ||
      !mapped ||
      mapped.threatType === ThreatType.UNKNOWN
    ) {
      outcome.allHaveTarget = false;
      outcome.diagnostics.push('missing_destination_target');
      continue;
    }
    const claim = completeTargetClaim(target, mapped, {
      index: outcome.claims.length,
      evidenceText: line.text,
      movementDirection: firstSlot(match, 'DIRECTION')?.direction ?? null,
      summary: 'route_list',
    });
    if (claim) {
      outcome.claims.push(claim);
    }
  }
  return outcome;
}

/** Route lines keep TARGET and CONTEXT roles; every other place is a spatial reference. */
function asRouteLocation(item: StructureParseLocation): StructureParseLocation {
  if (item.role === LocationMentionRole.TARGET) {
    return item;
  }
  return {
    ...item,
    role: item.role === 'CONTEXT' ? item.role : 'SPATIAL_REFERENCE',
  };
}

function routeListReason(finalizable: boolean, diagnostics: string[]): string {
  if (finalizable) {
    return 'route_list_complete';
  }
  return diagnostics.includes('missing_destination_target')
    ? 'missing_destination_target'
    : diagnostics[diagnostics.length - 1];
}

export const routeListEngine: StructureParser = {
  key: 'route_list',
  version: '1',
  supportedOutputSchemaVersions: ['1'],
  parse(input: StructureParserInput) {
    const setup = parseEngineConfig(this, input, RouteListConfigSchema);
    if (!setup.ok) {
      return setup.result;
    }
    const config = setup.config;
    const lines = splitNonEmptyLines(input.text);
    if (lines.length < 2) {
      return unmatchedResult('route_list_line_count');
    }
    const outcome = parseRouteLines(
      input.text,
      lines,
      config,
      templateContextOf(input, config),
    );
    if (!outcome) {
      return unmatchedResult('route_line_template_miss');
    }
    const { lineMatches, claims, diagnostics } = outcome;
    const leftover = unconsumedOf(input.text, lineMatches);
    const finalizable =
      outcome.allHaveTarget &&
      claims.length === lines.length &&
      leftover.length === 0;
    const slots = slotsOf(lineMatches);
    return {
      matched: true,
      deterministicFinalizable: finalizable,
      reason: routeListReason(finalizable, diagnostics),
      sections: lines.map((line) => sectionOf('route', line)),
      ...slotSummary(slots),
      locations: locationsFromSlots(slots).map(asRouteLocation),
      movementDirection: null,
      contextOnlyHeaderLocation: false,
      unconsumedText: leftover.text,
      unconsumedTextLength: leftover.length,
      diagnostics,
      claims: finalizable ? claims : [],
    };
  },
};
