import type { MovementDirection } from '../../common/enums';
import type { RuleTable } from '../../common/rule-table';
import type {
  DirectionOccurrence,
  RelativeSpan,
} from './direction-phrase-scan';

export interface MovementDirectionExtraction {
  direction: MovementDirection | null;
  ambiguous: boolean;
}

/** Inputs for binding direction phrases of a segment to one target mention. */
export interface TargetBindingContext {
  occurrences: DirectionOccurrence[];
  /** TARGET mentions of the segment, in text order. */
  targets: RelativeSpan[];
  /** The mention the claim is about; null when the caller has none. */
  current: RelativeSpan | null;
  /** One hazard heading to several targets may share a single direction. */
  allowShared: boolean;
}

/**
 * Which direction phrases belong to the current target. Several targets with
 * phrases between them (`A heading north, B heading south`) bind each phrase
 * to its nearest target; a tie that touches the current target is ambiguous.
 */
export const TARGET_BINDING_RULES: RuleTable<
  TargetBindingContext,
  MovementDirectionExtraction
> = [
  {
    id: 'no-direction-phrase',
    test: (context) => context.occurrences.length === 0,
    apply: () => noDirection(),
  },
  {
    id: 'single-target',
    test: (context) => context.targets.length <= 1,
    apply: (context) => uniqueDirections(allDirections(context)),
  },
  {
    id: 'shared-across-targets',
    test: (context) => context.allowShared && !isInterleaved(context),
    apply: (context) => uniqueDirections(allDirections(context)),
  },
  {
    id: 'no-current-target',
    test: (context) => context.current == null,
    apply: () => ambiguous(),
  },
  {
    id: 'nearest-target',
    test: () => true,
    apply: (context) => directionsNearestToCurrent(context),
  },
];

/** Direction evidence of one segment, in order of trust. */
export interface DirectionSourceContext {
  /** Course phrases (`heading north`) bound to the target. */
  explicit: MovementDirectionExtraction;
  /** Origin sides (`from the west`) bound to the target. */
  fromSide: MovementDirectionExtraction;
  /** Bearing from the last resolved ORIGIN/VIA path mention to the target. */
  pathBearing: () => MovementDirection | null;
}

/**
 * Text beats geometry: a course phrase wins, then an origin side, then the
 * bearing along the parsed path. Any ambiguity or disagreement between the
 * two phrase kinds gives no direction at all.
 */
export const DIRECTION_SOURCE_RULES: RuleTable<
  DirectionSourceContext,
  MovementDirectionExtraction
> = [
  {
    id: 'ambiguous-phrase',
    test: ({ explicit, fromSide }) => explicit.ambiguous || fromSide.ambiguous,
    apply: () => ambiguous(),
  },
  {
    id: 'conflicting-phrases',
    test: ({ explicit, fromSide }) =>
      explicit.direction != null &&
      fromSide.direction != null &&
      explicit.direction !== fromSide.direction,
    apply: () => ambiguous(),
  },
  {
    id: 'course-phrase',
    test: ({ explicit }) => explicit.direction != null,
    apply: ({ explicit }) => ({
      direction: explicit.direction,
      ambiguous: false,
    }),
  },
  {
    id: 'origin-side',
    test: ({ fromSide }) => fromSide.direction != null,
    apply: ({ fromSide }) => ({
      direction: fromSide.direction,
      ambiguous: false,
    }),
  },
  {
    id: 'path-bearing',
    test: () => true,
    apply: ({ pathBearing }) => ({
      direction: pathBearing(),
      ambiguous: false,
    }),
  },
];

function noDirection(): MovementDirectionExtraction {
  return { direction: null, ambiguous: false };
}

function ambiguous(): MovementDirectionExtraction {
  return { direction: null, ambiguous: true };
}

function allDirections(context: TargetBindingContext): MovementDirection[] {
  return context.occurrences.map((item) => item.direction);
}

/** Some phrase sits between the first and the last target. */
function isInterleaved(context: TargetBindingContext): boolean {
  const first = context.targets[0];
  const last = context.targets[context.targets.length - 1];
  return context.occurrences.some(
    (item) => item.start >= first.end && item.end <= last.start,
  );
}

function directionsNearestToCurrent(
  context: TargetBindingContext,
): MovementDirectionExtraction {
  const current = context.current;
  if (!current) {
    return ambiguous();
  }
  const bound: MovementDirection[] = [];
  for (const item of context.occurrences) {
    const assignment = nearestTargetAssignment(item, context.targets);
    if (assignment.tied) {
      if (spanDistance(item, current) === assignment.distance) {
        return ambiguous();
      }
      continue;
    }
    if (assignment.target?.key === current.key) {
      bound.push(item.direction);
    }
  }
  return uniqueDirections(bound);
}

function nearestTargetAssignment(
  occurrence: DirectionOccurrence,
  targets: RelativeSpan[],
): { target: RelativeSpan | null; tied: boolean; distance: number } {
  if (targets.length === 0) {
    return { target: null, tied: false, distance: Number.POSITIVE_INFINITY };
  }
  const ranked = targets.map((target) => ({
    target,
    distance: spanDistance(occurrence, target),
  }));
  const bestDistance = Math.min(...ranked.map((item) => item.distance));
  const matches = ranked.filter((item) => item.distance === bestDistance);
  if (matches.length > 1) {
    return { target: null, tied: true, distance: bestDistance };
  }
  return {
    target: matches[0]?.target ?? null,
    tied: false,
    distance: bestDistance,
  };
}

function spanDistance(
  occurrence: DirectionOccurrence,
  target: RelativeSpan,
): number {
  if (occurrence.start >= target.end) {
    return occurrence.start - target.end;
  }
  if (occurrence.end <= target.start) {
    return target.start - occurrence.end;
  }
  return 0;
}

function uniqueDirections(
  values: MovementDirection[],
): MovementDirectionExtraction {
  if (values.length === 0) {
    return noDirection();
  }
  if (new Set(values).size > 1) {
    return ambiguous();
  }
  return { direction: values[0], ambiguous: false };
}
