import { LocationMentionRole } from '../../common/enums';
import { firstMatchingRule } from '../../common/rule-table';
import { describeRuleTable } from '../../common/testing/describe-rule-table';
import type { LocationMentionOccurrence } from './location-mentions';
import {
  EFFECTIVE_ROLE_RULES,
  LocationMentionRoleSource,
  ROUTE_PATTERN_RULES,
  ROUTE_WORD_ROLE_RULES,
  SEGMENT_ROLE_RULES,
  type MarkerKind,
  type RouteMarker,
  type SegmentRoleContext,
} from './location-mention-roles.rules';

const { ORIGIN, VIA, TARGET } = LocationMentionRole;
const { PATH, DEFAULT, UNSET } = LocationMentionRoleSource;
const END = Number.POSITIVE_INFINITY;

function mention(
  phrase: string,
  start: number,
  extra: Partial<LocationMentionOccurrence> = {},
): LocationMentionOccurrence {
  return {
    start,
    end: start + phrase.length,
    text: phrase,
    normalizedPhrase: phrase.toLowerCase(),
    resolvedHit: null,
    candidates: [],
    ...extra,
  };
}

function marker(
  kind: MarkerKind,
  text: string,
  start: number,
  bare = false,
): RouteMarker {
  return { kind, text, start, end: start + text.length, bare };
}

// `from Alder via Birch toward Cedar`
const ALDER = mention('Alder', 5);
const BIRCH = mention('Birch', 15);
const CEDAR_LONG = mention('Cedar', 28);
const FROM = marker('ORIGIN', 'from', 0);
const VIA_MARKER = marker('VIA', 'via', 11);
const TOWARD = marker('TARGET', 'toward', 21);

// `from Alder to Cedar`
const CEDAR = mention('Cedar', 14);
const BARE_TO = marker('TARGET', 'to', 11, true);

describeRuleTable('ROUTE_PATTERN_RULES', ROUTE_PATTERN_RULES, [
  {
    rule: 'marked-route',
    name: 'from A via B toward C gives ORIGIN, VIA and TARGET spans',
    context: {
      mentions: [ALDER, BIRCH, CEDAR_LONG],
      markers: [FROM, VIA_MARKER, TOWARD],
    },
    expected: [
      { start: 4, end: 11, role: ORIGIN },
      { start: 14, end: 21, role: VIA },
      { start: 27, end: END, role: TARGET },
    ],
  },
  {
    rule: 'marked-route',
    name: 'from A toward C via B: each place takes the nearest route word before it',
    context: {
      // `from Alder toward Cedar via Birch`
      mentions: [ALDER, mention('Cedar', 18), mention('Birch', 28)],
      markers: [FROM, marker('TARGET', 'toward', 11), marker('VIA', 'via', 24)],
    },
    expected: [
      { start: 4, end: 11, role: ORIGIN },
      { start: 17, end: 24, role: TARGET },
      { start: 27, end: END, role: VIA },
    ],
  },
  {
    rule: 'marked-route',
    name: 'via B alone gives only the VIA span',
    context: { mentions: [BIRCH], markers: [VIA_MARKER] },
    expected: [{ start: 14, end: END, role: VIA }],
  },
  {
    rule: 'marked-route',
    name: 'from A to C gives ORIGIN and TARGET spans',
    context: { mentions: [ALDER, CEDAR], markers: [FROM, BARE_TO] },
    expected: [
      { start: 4, end: 11, role: ORIGIN },
      { start: 13, end: END, role: TARGET },
    ],
  },
  {
    rule: 'marked-route',
    name: 'a trailing via without a place adds no span',
    context: { mentions: [ALDER], markers: [FROM, VIA_MARKER] },
    expected: [{ start: 4, end: 11, role: ORIGIN }],
  },
  {
    rule: 'marked-route',
    name: 'heading toward C gives a TARGET span',
    context: {
      mentions: [CEDAR_LONG],
      markers: [TOWARD],
    },
    expected: [{ start: 27, end: END, role: TARGET }],
  },
  {
    rule: 'marked-route',
    name: 'a bare preposition before the route start opens no span',
    context: {
      // `at Alder heading toward Cedar`
      mentions: [mention('Alder', 3), mention('Cedar', 24)],
      markers: [
        marker('TARGET', 'at', 0, true),
        marker('TARGET', 'heading toward', 9),
      ],
    },
    expected: [{ start: 23, end: END, role: TARGET }],
  },
  {
    rule: 'marked-route',
    name: 'a crossing word starts an origin-to-target route',
    context: {
      // `across Birch from Alder to Cedar`
      mentions: [
        mention('Birch', 7),
        mention('Alder', 18),
        mention('Cedar', 27),
      ],
      markers: [
        marker('CROSSING', 'across', 0, true),
        marker('ORIGIN', 'from', 13),
        marker('TARGET', 'to', 24, true),
      ],
    },
    expected: [
      { start: 6, end: 13, role: VIA },
      { start: 17, end: 24, role: ORIGIN },
      { start: 26, end: END, role: TARGET },
    ],
  },
]);

describe('ROUTE_PATTERN_RULES without a route shape', () => {
  it('matches no rule for a bare preposition only', () => {
    expect(
      firstMatchingRule(ROUTE_PATTERN_RULES, {
        mentions: [CEDAR],
        markers: [BARE_TO],
      }),
    ).toBeNull();
  });

  it('matches no rule for a crossing word only', () => {
    expect(
      firstMatchingRule(ROUTE_PATTERN_RULES, {
        mentions: [CEDAR],
        markers: [marker('CROSSING', 'across', 7, true)],
      }),
    ).toBeNull();
  });
});

// `from Alder across Birch to Cedar`
const ACROSS_ON_ROUTE = marker('CROSSING', 'across', 11, true);
const CROSSING_ROUTE = {
  mentions: [ALDER, mention('Birch', 18), mention('Cedar', 27)],
  markers: [FROM, ACROSS_ON_ROUTE, marker('TARGET', 'to', 24, true)],
};
// `storms across Birch`
const ACROSS_AREA = marker('CROSSING', 'across', 7, true);

describeRuleTable('ROUTE_WORD_ROLE_RULES', ROUTE_WORD_ROLE_RULES, [
  {
    rule: 'crossing-on-route',
    name: 'across inside a from/to route is the stretch crossed',
    context: { marker: ACROSS_ON_ROUTE, route: CROSSING_ROUTE },
    expected: VIA,
  },
  {
    rule: 'crossing-over-area',
    name: 'across without an origin names the affected area',
    context: {
      marker: ACROSS_AREA,
      route: { mentions: [mention('Birch', 14)], markers: [ACROSS_AREA] },
    },
    expected: TARGET,
  },
  {
    rule: 'crossing-over-area',
    name: 'across with an origin but no destination place names an area',
    context: {
      marker: ACROSS_ON_ROUTE,
      route: {
        mentions: [ALDER, mention('Birch', 18)],
        markers: [FROM, ACROSS_ON_ROUTE],
      },
    },
    expected: TARGET,
  },
  {
    rule: 'origin-word',
    name: 'from gives ORIGIN',
    context: { marker: FROM, route: CROSSING_ROUTE },
    expected: ORIGIN,
  },
  {
    rule: 'via-word',
    name: 'via gives VIA',
    context: {
      marker: VIA_MARKER,
      route: { mentions: [BIRCH], markers: [VIA_MARKER] },
    },
    expected: VIA,
  },
  {
    rule: 'target-word',
    name: 'toward gives TARGET',
    context: {
      marker: TOWARD,
      route: { mentions: [CEDAR_LONG], markers: [TOWARD] },
    },
    expected: TARGET,
  },
  {
    rule: 'target-word',
    name: 'a bare preposition gives TARGET',
    context: {
      marker: BARE_TO,
      route: { mentions: [ALDER, CEDAR], markers: [FROM, BARE_TO] },
    },
    expected: TARGET,
  },
]);

function segment(overrides: Partial<SegmentRoleContext>): SegmentRoleContext {
  return {
    mentions: [],
    markers: [],
    hasRouteFeatures: true,
    spans: null,
    ...overrides,
  };
}

describeRuleTable('SEGMENT_ROLE_RULES', SEGMENT_ROLE_RULES, [
  {
    rule: 'no-route-words',
    name: 'plain mentions default to TARGET',
    context: segment({ mentions: [ALDER, CEDAR], hasRouteFeatures: false }),
    expected: [
      { ...ALDER, role: TARGET, roleSource: DEFAULT },
      { ...CEDAR, role: TARGET, roleSource: DEFAULT },
    ],
  },
  {
    rule: 'parsed-route',
    name: 'a route covering every mention locks the roles',
    context: segment({
      mentions: [ALDER, CEDAR],
      markers: [FROM, BARE_TO],
      spans: [
        { start: 4, end: 11, role: ORIGIN },
        { start: 13, end: END, role: TARGET },
      ],
    }),
    expected: [
      { ...ALDER, role: ORIGIN, roleSource: PATH },
      { ...CEDAR, role: TARGET, roleSource: PATH },
    ],
  },
  {
    rule: 'single-mention-after-route-word',
    name: 'a lone mention after via takes VIA',
    context: segment({ mentions: [BIRCH], markers: [VIA_MARKER] }),
    expected: [{ ...BIRCH, role: VIA, roleSource: PATH }],
  },
  {
    rule: 'single-mention',
    name: 'a lone mention after a motion verb defaults to TARGET',
    context: segment({ mentions: [CEDAR] }),
    expected: [{ ...CEDAR, role: TARGET, roleSource: DEFAULT }],
  },
  {
    rule: 'unparsed-route',
    name: 'a route that leaves a later mention uncovered leaves every role UNSET',
    context: segment({
      mentions: [ALDER, CEDAR],
      markers: [FROM],
      spans: [{ start: 4, end: 11, role: ORIGIN }],
    }),
    expected: [
      { ...ALDER, role: undefined, roleSource: UNSET },
      { ...CEDAR, role: undefined, roleSource: UNSET },
    ],
  },
]);

const PATH_VIA = mention('Birch', 15, { role: VIA, roleSource: PATH });
const DEFAULT_TARGET = mention('Cedar', 14, {
  role: TARGET,
  roleSource: DEFAULT,
});

describeRuleTable('EFFECTIVE_ROLE_RULES', EFFECTIVE_ROLE_RULES, [
  {
    rule: 'path-role-conflict',
    name: 'the LLM cannot override a PATH role',
    context: { mention: PATH_VIA, llmRole: TARGET },
    expected: { role: VIA, conflict: true },
  },
  {
    rule: 'path-role',
    name: 'a PATH role the LLM agrees with',
    context: { mention: PATH_VIA, llmRole: VIA },
    expected: { role: VIA, conflict: false },
  },
  {
    rule: 'path-role',
    name: 'a PATH role without an LLM role',
    context: { mention: PATH_VIA, llmRole: undefined },
    expected: { role: VIA, conflict: false },
  },
  {
    rule: 'llm-role',
    name: 'the LLM role replaces a default role',
    context: { mention: DEFAULT_TARGET, llmRole: ORIGIN },
    expected: { role: ORIGIN, conflict: false },
  },
  {
    rule: 'mention-role',
    name: 'the default role stays without an LLM role',
    context: { mention: DEFAULT_TARGET, llmRole: undefined },
    expected: { role: TARGET, conflict: false },
  },
  {
    rule: 'no-role',
    name: 'no mention and no LLM role',
    context: { mention: null, llmRole: undefined },
    expected: { role: null, conflict: false },
  },
]);
