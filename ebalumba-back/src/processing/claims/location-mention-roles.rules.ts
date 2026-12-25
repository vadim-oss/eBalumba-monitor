import { LocationMentionRole } from '../../common/enums';
import {
  applyFirstMatchingRule,
  type RuleTable,
} from '../../common/rule-table';
import type { LocationMentionOccurrence } from './location-mentions';

export enum LocationMentionRoleSource {
  PATH = 'PATH',
  DEFAULT = 'DEFAULT',
  UNSET = 'UNSET',
}

export type MarkerKind = 'ORIGIN' | 'VIA' | 'TARGET' | 'CROSSING';

/**
 * A route word found in the text (`from`, `via`, `toward`, bare `at`,
 * crossing `across`). Bare words and crossing words are not route evidence
 * on their own.
 */
export interface RouteMarker {
  kind: MarkerKind;
  start: number;
  end: number;
  text: string;
  bare: boolean;
}

/** Mentions starting inside [start, end) take `role`. */
export interface RoleSpan {
  start: number;
  end: number;
  role: LocationMentionRole;
}

export interface RouteContext {
  mentions: LocationMentionOccurrence[];
  /** Route words of the segment in text order. */
  markers: RouteMarker[];
}

/**
 * How a segment's route words become role spans. A route is read word by
 * word, so the order of the phrases does not matter (`from A toward B via
 * C`, `toward B from A`, `via C from A toward B` all give A ORIGIN, C VIA,
 * B TARGET): it starts at the first non-bare route word that is followed by
 * a place (`routeStartIndex`), and from there every place takes the role of
 * the nearest route word before it (`ROUTE_WORD_ROLE_RULES`), bare
 * prepositions included (`from A to B`). Places before the route start keep
 * the default role.
 */
export const ROUTE_PATTERN_RULES: RuleTable<RouteContext, RoleSpan[]> = [
  {
    id: 'marked-route',
    test: (context) => routeStartIndex(context) >= 0,
    apply: (context) => markedRouteSpans(context),
  },
];

export interface RouteWordContext {
  marker: RouteMarker;
  route: RouteContext;
}

/**
 * The role a route word gives to the places that follow it. `across` names
 * the area a hazard affects (`storms across Northfield`) unless the segment
 * is an origin-to-target route, where it is the stretch crossed on the way
 * (`from Westhaven across Highmoor to Lakeshire`).
 */
export const ROUTE_WORD_ROLE_RULES: RuleTable<
  RouteWordContext,
  LocationMentionRole
> = [
  {
    id: 'crossing-on-route',
    test: ({ marker, route }) =>
      marker.kind === 'CROSSING' && isOriginToTargetRoute(route),
    apply: () => LocationMentionRole.VIA,
  },
  {
    id: 'crossing-over-area',
    test: ({ marker }) => marker.kind === 'CROSSING',
    apply: () => LocationMentionRole.TARGET,
  },
  {
    id: 'origin-word',
    test: ({ marker }) => marker.kind === 'ORIGIN',
    apply: () => LocationMentionRole.ORIGIN,
  },
  {
    id: 'via-word',
    test: ({ marker }) => marker.kind === 'VIA',
    apply: () => LocationMentionRole.VIA,
  },
  {
    id: 'target-word',
    test: () => true,
    apply: () => LocationMentionRole.TARGET,
  },
];

export interface SegmentRoleContext {
  mentions: LocationMentionOccurrence[];
  markers: RouteMarker[];
  /** Route markers or motion verbs are present. */
  hasRouteFeatures: boolean;
  /** Spans of the matched route pattern; null when none matched. */
  spans: RoleSpan[] | null;
}

/** The mentions of one segment with their roles; UNSET when no rule decided one. */
export type SegmentRoles = LocationMentionOccurrence[];

/**
 * Role assignment for the mentions of one strong segment. A parsed route
 * must cover every mention from its first span on; otherwise a lone mention
 * may still take the role of the route word before it, and several mentions
 * stay without a role (UNSET) for the LLM to decide.
 */
export const SEGMENT_ROLE_RULES: RuleTable<SegmentRoleContext, SegmentRoles> = [
  {
    id: 'no-route-words',
    test: (context) => !context.hasRouteFeatures,
    apply: (context) => withDefaultTarget(context.mentions),
  },
  {
    id: 'parsed-route',
    test: (context) => coveredRoute(context) !== null,
    apply: (context) => coveredRoute(context) ?? [],
  },
  {
    id: 'single-mention-after-route-word',
    test: (context) =>
      context.mentions.length === 1 &&
      roleFromPrecedingViaOrOrigin(context.mentions[0], context.markers) !==
        null,
    apply: (context) => [
      {
        ...context.mentions[0],
        role:
          roleFromPrecedingViaOrOrigin(context.mentions[0], context.markers) ??
          undefined,
        roleSource: LocationMentionRoleSource.PATH,
      },
    ],
  },
  {
    id: 'single-mention',
    test: (context) => context.mentions.length === 1,
    apply: (context) => withDefaultTarget(context.mentions),
  },
  {
    id: 'unparsed-route',
    test: () => true,
    apply: (context) =>
      context.mentions.map((mention) => ({
        ...mention,
        role: undefined,
        roleSource: LocationMentionRoleSource.UNSET,
      })),
  },
];

export interface EffectiveRoleContext {
  mention: LocationMentionOccurrence | null | undefined;
  llmRole: LocationMentionRole | undefined;
}

export interface EffectiveRole {
  role: LocationMentionRole | null;
  conflict: boolean;
}

/**
 * A role read from an explicit route (PATH) is locked: the LLM cannot change
 * it, and a different LLM role is reported as a conflict. Otherwise the LLM
 * role wins over a default role.
 */
export const EFFECTIVE_ROLE_RULES: RuleTable<
  EffectiveRoleContext,
  EffectiveRole
> = [
  {
    id: 'path-role-conflict',
    test: ({ mention, llmRole }) =>
      lockedRole(mention) != null &&
      llmRole != null &&
      llmRole !== lockedRole(mention),
    apply: ({ mention }) => ({ role: lockedRole(mention), conflict: true }),
  },
  {
    id: 'path-role',
    test: ({ mention }) => lockedRole(mention) != null,
    apply: ({ mention }) => ({ role: lockedRole(mention), conflict: false }),
  },
  {
    id: 'llm-role',
    test: ({ llmRole }) => Boolean(llmRole),
    apply: ({ llmRole }) => ({ role: llmRole ?? null, conflict: false }),
  },
  {
    id: 'mention-role',
    test: ({ mention }) => Boolean(mention?.role),
    apply: ({ mention }) => ({ role: mention?.role ?? null, conflict: false }),
  },
  {
    id: 'no-role',
    test: () => true,
    apply: () => ({ role: null, conflict: false }),
  },
];

function lockedRole(
  mention: LocationMentionOccurrence | null | undefined,
): LocationMentionRole | null {
  if (mention?.roleSource !== LocationMentionRoleSource.PATH) {
    return null;
  }
  return mention.role ?? null;
}

/** The mentions tagged by the route, or null when a mention after its start is left out. */
function coveredRoute(
  context: SegmentRoleContext,
): LocationMentionOccurrence[] | null {
  if (!context.spans) {
    return null;
  }
  const firstRouteStart = Math.min(...context.spans.map((span) => span.start));
  const tagged = applySpans(context.mentions, context.spans);
  const uncovered = tagged.some(
    (mention) =>
      mention.start >= firstRouteStart &&
      mention.roleSource !== LocationMentionRoleSource.PATH,
  );
  return uncovered ? null : tagged;
}

/**
 * Index of the first route word that starts a route and is followed by a
 * place; -1 when none. Bare prepositions never start one; a crossing word
 * does inside an origin-to-target route.
 */
function routeStartIndex(context: RouteContext): number {
  const crossingIsRoute = isOriginToTargetRoute(context);
  return context.markers.findIndex(
    (marker, index) =>
      (!marker.bare || (marker.kind === 'CROSSING' && crossingIsRoute)) &&
      placesAfter(context, index).length > 0,
  );
}

function markedRouteSpans(context: RouteContext): RoleSpan[] {
  const startIndex = routeStartIndex(context);
  if (startIndex < 0) {
    return [];
  }
  const spans: RoleSpan[] = [];
  for (let index = startIndex; index < context.markers.length; index += 1) {
    if (placesAfter(context, index).length === 0) {
      continue;
    }
    const marker = context.markers[index];
    spans.push({
      start: marker.end,
      end: spanEnd(context, index),
      role: applyFirstMatchingRule(ROUTE_WORD_ROLE_RULES, {
        marker,
        route: context,
      }),
    });
  }
  return spans;
}

/** Both an origin word and a destination word of the segment name a place. */
function isOriginToTargetRoute(context: RouteContext): boolean {
  const hasPlaceAfter = (kind: MarkerKind) =>
    context.markers.some(
      (marker, index) =>
        marker.kind === kind && placesAfter(context, index).length > 0,
    );
  return hasPlaceAfter('ORIGIN') && hasPlaceAfter('TARGET');
}

/** Mentions between the route word at `index` and the next route word. */
function placesAfter(
  context: RouteContext,
  index: number,
): LocationMentionOccurrence[] {
  return inRange(
    context.mentions,
    context.markers[index].end,
    spanEnd(context, index),
  );
}

function spanEnd(context: RouteContext, index: number): number {
  return context.markers[index + 1]?.start ?? Number.POSITIVE_INFINITY;
}

function roleFromPrecedingViaOrOrigin(
  mention: LocationMentionOccurrence,
  markers: RouteMarker[],
): LocationMentionRole | null {
  const preceding = markers
    .filter(
      (marker) =>
        (marker.kind === 'VIA' || marker.kind === 'ORIGIN') &&
        marker.end <= mention.start,
    )
    .sort((left, right) => left.start - right.start);
  const marker = preceding[preceding.length - 1];
  if (marker?.kind === 'VIA') {
    return LocationMentionRole.VIA;
  }
  if (marker?.kind === 'ORIGIN') {
    return LocationMentionRole.ORIGIN;
  }
  return null;
}

export function withDefaultTarget(
  mentions: LocationMentionOccurrence[],
): LocationMentionOccurrence[] {
  return mentions.map((mention) => ({
    ...mention,
    role: LocationMentionRole.TARGET,
    roleSource: LocationMentionRoleSource.DEFAULT,
  }));
}

function inRange(
  mentions: LocationMentionOccurrence[],
  start: number,
  end: number,
): LocationMentionOccurrence[] {
  return mentions.filter(
    (mention) => mention.start >= start && mention.start < end,
  );
}

function applySpans(
  mentions: LocationMentionOccurrence[],
  spans: RoleSpan[],
): LocationMentionOccurrence[] {
  return mentions.map((mention) => {
    const span = spans.find(
      (item) => mention.start >= item.start && mention.start < item.end,
    );
    if (!span) {
      return {
        ...mention,
        role: LocationMentionRole.TARGET,
        roleSource: LocationMentionRoleSource.DEFAULT,
      };
    }
    return {
      ...mention,
      role: span.role,
      roleSource: LocationMentionRoleSource.PATH,
    };
  });
}
