import {
  LocationMentionRole,
  MovementDirection,
  SignalKind,
} from '../../common/enums';
import { applyFirstMatchingRule } from '../../common/rule-table';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type { GeoJsonPoint } from '../../geo/geojson.types';
import type { LocationMentionOccurrence } from './location-mentions';
import { LocationMentionRoleSource } from './location-mention-roles';
import { splitStrongTextSegments, type TextSegment } from './text-segments';
import {
  findExplicitDirectionOccurrences,
  findOriginSideDirectionOccurrences,
  type DirectionOccurrence,
  type RelativeSpan,
} from './direction-phrase-scan';
import {
  DIRECTION_SOURCE_RULES,
  TARGET_BINDING_RULES,
  type MovementDirectionExtraction,
} from './movement-direction.rules';

export type { MovementDirectionExtraction } from './movement-direction.rules';

export interface DirectionThreatSpan {
  start: number;
  end: number;
  kind?: SignalKind;
}

const EIGHT_DIRECTIONS: MovementDirection[] = [
  MovementDirection.NORTH,
  MovementDirection.NORTH_EAST,
  MovementDirection.EAST,
  MovementDirection.SOUTH_EAST,
  MovementDirection.SOUTH,
  MovementDirection.SOUTH_WEST,
  MovementDirection.WEST,
  MovementDirection.NORTH_WEST,
];

export interface MovementDirectionInput {
  segmentText: string;
  segmentStart?: number;
  targetMention: LocationMentionOccurrence | null;
  segmentMentions: LocationMentionOccurrence[];
  directionTargetMentions?: LocationMentionOccurrence[];
  targetCenter?: [number, number] | null;
  segmentThreats?: DirectionThreatSpan[];
  allowSharedDirectionAcrossTargets?: boolean;
}

/**
 * Direction of travel for the target of one text segment. Phrases are found
 * in the text, bound to the target (`TARGET_BINDING_RULES`), and the evidence
 * kinds are ranked by `DIRECTION_SOURCE_RULES`.
 */
export function extractMovementDirection(
  input: MovementDirectionInput,
): MovementDirectionExtraction {
  const segmentStart = input.segmentStart ?? 0;
  const targets = targetSpans(
    input.directionTargetMentions ?? input.segmentMentions,
    input.targetMention,
  ).map((target) => toRelativeSpan(target, segmentStart));
  const current = input.targetMention
    ? toRelativeSpan(input.targetMention, segmentStart)
    : null;
  const allowShared = resolveAllowSharedDirection(
    input.allowSharedDirectionAcrossTargets,
    input.segmentThreats,
    targets.length,
  );
  const locationSpans = input.segmentMentions.map((mention) =>
    toRelativeSpan(mention, segmentStart),
  );
  const bind = (occurrences: DirectionOccurrence[]) =>
    applyFirstMatchingRule(TARGET_BINDING_RULES, {
      occurrences,
      targets,
      current,
      allowShared,
    });
  return applyFirstMatchingRule(DIRECTION_SOURCE_RULES, {
    explicit: bind(
      findExplicitDirectionOccurrences(input.segmentText, locationSpans),
    ),
    fromSide: bind(
      findOriginSideDirectionOccurrences(input.segmentText, locationSpans),
    ),
    pathBearing: () => bearingFromPath(input),
  });
}

export interface ClaimMovementDirectionInput {
  text: string;
  targetMention: LocationMentionOccurrence | null;
  mentions: LocationMentionOccurrence[];
  llmDirection?: MovementDirection | null;
  targetHit?: IndexedLocationPhrase | null;
  threatMentions?: DirectionThreatSpan[];
  directionTargetMentions?: LocationMentionOccurrence[];
}

/** Text evidence decides; the LLM direction fills in when the text is silent or ambiguous. */
export function resolveClaimMovementDirection(
  input: ClaimMovementDirectionInput,
): MovementDirection | null {
  const llmDirection = input.llmDirection ?? null;
  if (input.targetMention?.start == null) {
    return llmDirection;
  }
  const extracted = extractMovementDirection(
    segmentDirectionInput(input, input.targetMention),
  );
  if (extracted.ambiguous) {
    return llmDirection;
  }
  return extracted.direction ?? llmDirection;
}

/** The strong segment around the target, with only the items inside it. */
function segmentDirectionInput(
  input: ClaimMovementDirectionInput,
  targetMention: LocationMentionOccurrence,
): MovementDirectionInput {
  const segment = segmentForMention(input.text, targetMention);
  const inSegment = <T extends { start: number }>(items: T[]): T[] =>
    items.filter(
      (item) => item.start >= segment.start && item.start < segment.end,
    );
  const result: MovementDirectionInput = {
    segmentText: segment.text,
    segmentStart: segment.start,
    targetMention,
    segmentMentions: inSegment(input.mentions),
    segmentThreats: inSegment(input.threatMentions ?? []),
  };
  if (input.directionTargetMentions !== undefined) {
    result.directionTargetMentions = inSegment(input.directionTargetMentions);
  }
  if (input.targetHit !== undefined) {
    result.targetCenter = geoPointCoordinates(input.targetHit?.region.center);
  }
  return result;
}

export function canShareDirectionAcrossTargets(
  threatCount: number,
  targetCount: number,
): boolean {
  return threatCount === 1 && targetCount > 1;
}

export function bearingToMovementDirection(
  from: [number, number],
  to: [number, number],
): MovementDirection | null {
  if (from[0] === to[0] && from[1] === to[1]) {
    return null;
  }
  const degrees = initialBearingDegrees(from, to);
  const index = Math.round(degrees / 45) % 8;
  return EIGHT_DIRECTIONS[index] ?? null;
}

function segmentForMention(
  text: string,
  mention: LocationMentionOccurrence,
): TextSegment {
  const segments = splitStrongTextSegments(text);
  return (
    segments.find(
      (segment) =>
        mention.start >= segment.start && mention.start < segment.end,
    ) ?? { start: 0, end: text.length, text }
  );
}

function targetSpans(
  segmentMentions: LocationMentionOccurrence[],
  current: LocationMentionOccurrence | null,
): LocationMentionOccurrence[] {
  const targets = segmentMentions.filter(
    (mention) => mention.role === LocationMentionRole.TARGET,
  );
  if (
    current?.role === LocationMentionRole.TARGET &&
    !targets.some(
      (mention) =>
        mention.start === current.start && mention.end === current.end,
    )
  ) {
    return [...targets, current].sort(
      (left, right) => left.start - right.start,
    );
  }
  return targets.sort((left, right) => left.start - right.start);
}

function resolveAllowSharedDirection(
  explicit: boolean | undefined,
  threats: DirectionThreatSpan[] | undefined,
  targetCount: number,
): boolean {
  if (explicit !== undefined) {
    return explicit && targetCount > 1;
  }
  if (!threats) {
    return false;
  }
  return canShareDirectionAcrossTargets(
    countDirectionThreats(threats),
    targetCount,
  );
}

function countDirectionThreats(threats: DirectionThreatSpan[]): number {
  return threats.filter((threat) => threat.kind !== SignalKind.INFO).length;
}

function toRelativeSpan(
  mention: LocationMentionOccurrence,
  segmentStart: number,
): RelativeSpan {
  return {
    start: mention.start - segmentStart,
    end: mention.end - segmentStart,
    key: `${mention.start}:${mention.end}`,
  };
}

function bearingFromPath(input: {
  targetMention: LocationMentionOccurrence | null;
  segmentMentions: LocationMentionOccurrence[];
  targetCenter?: [number, number] | null;
}): MovementDirection | null {
  const targetCenter =
    input.targetCenter !== undefined
      ? input.targetCenter
      : resolvedHitCenter(input.targetMention);
  if (!targetCenter) {
    return null;
  }
  const anchors = input.segmentMentions
    .filter(
      (mention) =>
        mention.roleSource === LocationMentionRoleSource.PATH &&
        (mention.role === LocationMentionRole.ORIGIN ||
          mention.role === LocationMentionRole.VIA),
    )
    .sort((left, right) => left.start - right.start);
  const last = anchors[anchors.length - 1];
  const from = resolvedHitCenter(last);
  if (!from) {
    return null;
  }
  return bearingToMovementDirection(from, targetCenter);
}

function resolvedHitCenter(
  mention: LocationMentionOccurrence | null | undefined,
): [number, number] | null {
  return geoPointCoordinates(mention?.resolvedHit?.region.center);
}

export function geoPointCoordinates(
  point: GeoJsonPoint | null | undefined,
): [number, number] | null {
  if (!point || point.type !== 'Point' || !Array.isArray(point.coordinates)) {
    return null;
  }
  const [longitude, latitude] = point.coordinates;
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    return null;
  }
  return [longitude, latitude];
}

function initialBearingDegrees(
  from: [number, number],
  to: [number, number],
): number {
  const fromLat = toRadians(from[1]);
  const toLat = toRadians(to[1]);
  const deltaLon = toRadians(to[0] - from[0]);
  const y = Math.sin(deltaLon) * Math.cos(toLat);
  const x =
    Math.cos(fromLat) * Math.sin(toLat) -
    Math.sin(fromLat) * Math.cos(toLat) * Math.cos(deltaLon);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}
