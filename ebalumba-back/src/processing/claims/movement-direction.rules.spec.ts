import { MovementDirection } from '../../common/enums';
import { describeRuleTable } from '../../common/testing/describe-rule-table';
import type {
  DirectionOccurrence,
  RelativeSpan,
} from './direction-phrase-scan';
import {
  DIRECTION_SOURCE_RULES,
  TARGET_BINDING_RULES,
  type DirectionSourceContext,
  type MovementDirectionExtraction,
  type TargetBindingContext,
} from './movement-direction.rules';

const { NORTH, SOUTH, EAST } = MovementDirection;

function span(start: number, end: number): RelativeSpan {
  return { start, end, key: `${start}:${end}` };
}

function phrase(
  start: number,
  end: number,
  direction: MovementDirection,
): DirectionOccurrence {
  return { start, end, direction };
}

function found(direction: MovementDirection): MovementDirectionExtraction {
  return { direction, ambiguous: false };
}

const NONE: MovementDirectionExtraction = { direction: null, ambiguous: false };
const AMBIGUOUS: MovementDirectionExtraction = {
  direction: null,
  ambiguous: true,
};

function binding(
  overrides: Partial<TargetBindingContext>,
): TargetBindingContext {
  return {
    occurrences: [],
    targets: [],
    current: null,
    allowShared: false,
    ...overrides,
  };
}

// Offsets: Alder 0-5, Birch 20-25; phrases sit between or after them.
const ALDER = span(0, 5);
const BIRCH = span(20, 25);

describeRuleTable('TARGET_BINDING_RULES', TARGET_BINDING_RULES, [
  {
    rule: 'no-direction-phrase',
    name: 'no phrase gives no direction',
    context: binding({ targets: [ALDER], current: ALDER }),
    expected: NONE,
  },
  {
    rule: 'single-target',
    name: 'one target takes the single phrase',
    context: binding({
      occurrences: [phrase(6, 19, NORTH)],
      targets: [ALDER],
      current: ALDER,
    }),
    expected: found(NORTH),
  },
  {
    rule: 'single-target',
    name: 'one target with two different phrases is ambiguous',
    context: binding({
      occurrences: [phrase(6, 19, NORTH), phrase(26, 39, SOUTH)],
      targets: [ALDER],
      current: ALDER,
    }),
    expected: AMBIGUOUS,
  },
  {
    rule: 'shared-across-targets',
    name: 'one hazard to two targets shares a trailing phrase',
    context: binding({
      occurrences: [phrase(26, 39, EAST)],
      targets: [ALDER, BIRCH],
      current: ALDER,
      allowShared: true,
    }),
    expected: found(EAST),
  },
  {
    rule: 'no-current-target',
    name: 'interleaved phrases without a current target are ambiguous',
    context: binding({
      occurrences: [phrase(6, 19, NORTH)],
      targets: [ALDER, BIRCH],
      allowShared: true,
    }),
    expected: AMBIGUOUS,
  },
  {
    rule: 'nearest-target',
    name: 'each phrase binds to its nearest target',
    context: binding({
      occurrences: [phrase(6, 12, NORTH), phrase(26, 39, SOUTH)],
      targets: [ALDER, BIRCH],
      current: BIRCH,
    }),
    expected: found(SOUTH),
  },
  {
    rule: 'nearest-target',
    name: 'a phrase equally close to the current target is ambiguous',
    context: binding({
      occurrences: [phrase(10, 15, NORTH)],
      targets: [ALDER, BIRCH],
      current: ALDER,
    }),
    expected: AMBIGUOUS,
  },
]);

function sources(
  explicit: MovementDirectionExtraction,
  fromSide: MovementDirectionExtraction,
  pathBearing: MovementDirection | null = null,
): DirectionSourceContext {
  return { explicit, fromSide, pathBearing: () => pathBearing };
}

describeRuleTable('DIRECTION_SOURCE_RULES', DIRECTION_SOURCE_RULES, [
  {
    rule: 'ambiguous-phrase',
    name: 'an ambiguous course phrase gives no direction',
    context: sources(AMBIGUOUS, found(NORTH), EAST),
    expected: AMBIGUOUS,
  },
  {
    rule: 'ambiguous-phrase',
    name: 'an ambiguous origin side gives no direction',
    context: sources(found(NORTH), AMBIGUOUS),
    expected: AMBIGUOUS,
  },
  {
    rule: 'conflicting-phrases',
    name: 'course and origin side disagree',
    context: sources(found(NORTH), found(SOUTH)),
    expected: AMBIGUOUS,
  },
  {
    rule: 'course-phrase',
    name: 'a course phrase wins over the path bearing',
    context: sources(found(NORTH), found(NORTH), EAST),
    expected: found(NORTH),
  },
  {
    rule: 'origin-side',
    name: 'an origin side alone gives its heading',
    context: sources(NONE, found(EAST), SOUTH),
    expected: found(EAST),
  },
  {
    rule: 'path-bearing',
    name: 'without phrases the path bearing decides',
    context: sources(NONE, NONE, SOUTH),
    expected: found(SOUTH),
  },
  {
    rule: 'path-bearing',
    name: 'without phrases or path there is no direction',
    context: sources(NONE, NONE),
    expected: NONE,
  },
]);
