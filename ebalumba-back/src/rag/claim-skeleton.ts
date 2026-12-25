import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  LocationMentionRole,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { RegionType } from '../common/enums';
import {
  nextHierarchicalPlaceholder,
  type PlaceholderGeo,
} from './hierarchical-placeholders';

export interface LocationPlaceholderOccurrence {
  mentionText: string | null;
  start: number | null;
  end: number | null;
  provenance: ClaimLocationSource;
  rawMessageId: string | null;
  replyDepth: number | null;
}

export interface LocationPlaceholderMeta {
  regionId: string | null;
  unresolved?: boolean;
  candidateGroup?: Array<{ regionId: string; regionType: string }>;
  provenance?: ClaimLocationSource;
  mentionText?: string | null;
  start?: number | null;
  end?: number | null;
  rawMessageId?: string | null;
  replyRawMessageId?: string | null;
  replyDepth?: number | null;
  occurrences?: LocationPlaceholderOccurrence[];
  /** Hierarchical grammar metadata; absent on UNRESOLVED. */
  regionType?: RegionType | null;
  stateGroup?: number | null;
  typeOrdinal?: number | null;
  stateAncestorId?: string | null;
  /** Typed administrative ancestry, root first; `ancestorIds` are its ids. */
  ancestors?: Array<{ id: string; type: RegionType }>;
  ancestorIds?: string[];
}

export interface LocationPlaceholderMapping {
  [placeholder: string]: LocationPlaceholderMeta;
}

export interface ClaimSkeletonItem {
  kind: SignalKind;
  action: ThreatAction;
  threatType: ThreatType | null;
  role: LocationMentionRole;
  scopeType: ThreatScope | null;
  movementDirection: MovementDirection | null;
  infoHorizon: InfoHorizon | null;
  locationSource: ClaimLocationSource;
  contextRelation: ClaimContextRelation;
  locationPlaceholder: string | null;
  contextRawMessageId?: string | null;
  replyDepth?: number | null;
}

export interface ClaimSkeletonBuildResult {
  claimSkeleton: ClaimSkeletonItem[];
  locationPlaceholders: LocationPlaceholderMapping;
}

export interface MostSpecificClaimLocation {
  regionId: string | null;
  scopeType: ThreatScope | null;
}

export function mostSpecificClaimLocation(
  claim: ResolvedClaim,
): MostSpecificClaimLocation {
  const location = claim.location;
  if (location?.settlementId) {
    return {
      regionId: location.settlementId,
      scopeType: ThreatScope.SETTLEMENT,
    };
  }
  if (location?.communityId) {
    return {
      regionId: location.communityId,
      scopeType: ThreatScope.COMMUNITY,
    };
  }
  if (location?.stateId) {
    return { regionId: location.stateId, scopeType: ThreatScope.STATE };
  }
  if (location?.countryId) {
    return { regionId: location.countryId, scopeType: ThreatScope.COUNTRY };
  }
  return { regionId: null, scopeType: null };
}

export function placeholderForRegion(
  mapping: LocationPlaceholderMapping,
  regionId: string,
): string | null {
  for (const [placeholder, value] of Object.entries(mapping)) {
    if (value.regionId === regionId) {
      return placeholder;
    }
  }
  return null;
}

/**
 * Placeholder of one occurrence: the same region reuses its placeholder;
 * a new one is named by the hierarchical grammar from `geo`. Without a region,
 * with `meta.unresolved` or without a proven `geo` it is `UNRESOLVED_<k>`.
 */
export function assignPlaceholder(
  mapping: LocationPlaceholderMapping,
  regionId: string | null,
  meta: Omit<LocationPlaceholderMeta, 'regionId'> = {},
  geo: PlaceholderGeo | null = null,
): string {
  const occurrence = occurrenceFromMeta(meta);
  if (regionId) {
    const existingKey = placeholderForRegion(mapping, regionId);
    if (existingKey) {
      const existing = mapping[existingKey];
      if (existing) {
        appendOccurrence(existing, occurrence);
      }
      return existingKey;
    }
  }
  const next = nextHierarchicalPlaceholder(
    mapping,
    regionId && !meta.unresolved ? geo : null,
  );
  const placeholder = next.key;
  mapping[placeholder] = {
    regionId,
    ...meta,
    ...(next.meta ?? {}),
    mentionText: occurrence.mentionText,
    start: occurrence.start,
    end: occurrence.end,
    rawMessageId: occurrence.rawMessageId,
    replyRawMessageId: meta.replyRawMessageId ?? occurrence.rawMessageId,
    replyDepth: occurrence.replyDepth,
    provenance: occurrence.provenance,
    occurrences: [occurrence],
  };
  return placeholder;
}

/**
 * Flat metadata fields that describe a single occurrence on their own.
 * `buildClaimSkeleton` always writes an `occurrences` list, but a labeled
 * dataset row (`LabeledDatasetRowSchema`, where `occurrences` is optional)
 * may carry only these fields; such metadata reads as one occurrence.
 */
const FLAT_OCCURRENCE_FIELDS = [
  'mentionText',
  'start',
  'end',
  'provenance',
  'rawMessageId',
  'replyRawMessageId',
  'replyDepth',
] as const satisfies ReadonlyArray<keyof LocationPlaceholderMeta>;

/** The mention occurrences of one placeholder, in text order. */
export function occurrencesOf(
  meta: LocationPlaceholderMeta | undefined,
): LocationPlaceholderOccurrence[] {
  if (!meta) {
    return [];
  }
  if (Array.isArray(meta.occurrences) && meta.occurrences.length > 0) {
    return sortOccurrences(meta.occurrences);
  }
  if (FLAT_OCCURRENCE_FIELDS.some((field) => meta[field] != null)) {
    return [
      {
        mentionText: meta.mentionText ?? null,
        start: meta.start ?? null,
        end: meta.end ?? null,
        provenance: meta.provenance ?? ClaimLocationSource.CURRENT,
        rawMessageId: meta.rawMessageId || meta.replyRawMessageId || null,
        replyDepth: meta.replyDepth ?? null,
      },
    ];
  }
  return [];
}

function occurrenceFromMeta(
  meta: Omit<LocationPlaceholderMeta, 'regionId'>,
): LocationPlaceholderOccurrence {
  const first: Partial<LocationPlaceholderOccurrence> =
    (Array.isArray(meta.occurrences) ? meta.occurrences[0] : undefined) ?? {};
  return {
    mentionText: ownOrInherited(meta.mentionText, first.mentionText),
    start: ownOrInherited(meta.start, first.start),
    end: ownOrInherited(meta.end, first.end),
    provenance:
      ownOrInherited(meta.provenance, first.provenance) ??
      ClaimLocationSource.CURRENT,
    rawMessageId:
      meta.rawMessageId || meta.replyRawMessageId || first.rawMessageId || null,
    replyDepth: ownOrInherited(meta.replyDepth, first.replyDepth),
  };
}

function ownOrInherited<T>(
  own: T | null | undefined,
  inherited: T | null | undefined,
): T | null {
  return own ?? inherited ?? null;
}

function appendOccurrence(
  existing: LocationPlaceholderMeta,
  occurrence: LocationPlaceholderOccurrence,
): void {
  const current = occurrencesOf(existing);
  if (current.some((item) => sameOccurrence(item, occurrence))) {
    existing.occurrences = current;
    return;
  }
  existing.occurrences = sortOccurrences([...current, occurrence]);
}

function sameOccurrence(
  left: LocationPlaceholderOccurrence,
  right: LocationPlaceholderOccurrence,
): boolean {
  return (
    left.mentionText === right.mentionText &&
    left.start === right.start &&
    left.end === right.end &&
    left.provenance === right.provenance &&
    left.rawMessageId === right.rawMessageId &&
    left.replyDepth === right.replyDepth
  );
}

function sortOccurrences(
  items: LocationPlaceholderOccurrence[],
): LocationPlaceholderOccurrence[] {
  const rank = (value: ClaimLocationSource): number => {
    if (value === ClaimLocationSource.CURRENT) {
      return 0;
    }
    if (value === ClaimLocationSource.REPLY) {
      return 1;
    }
    return 2;
  };
  return [...items].sort((left, right) => {
    const byProvenance = rank(left.provenance) - rank(right.provenance);
    if (byProvenance !== 0) {
      return byProvenance;
    }
    const byDepth = (left.replyDepth ?? 0) - (right.replyDepth ?? 0);
    if (byDepth !== 0) {
      return byDepth;
    }
    const byStart = (left.start ?? 0) - (right.start ?? 0);
    if (byStart !== 0) {
      return byStart;
    }
    const byEnd = (left.end ?? 0) - (right.end ?? 0);
    if (byEnd !== 0) {
      return byEnd;
    }
    return (left.rawMessageId ?? '').localeCompare(right.rawMessageId ?? '');
  });
}

export function buildClaimSkeleton(
  claims: ResolvedClaim[],
  locationPlaceholders: LocationPlaceholderMapping = {},
): ClaimSkeletonBuildResult {
  const claimSkeleton = claims.map((claim) => {
    const target = mostSpecificClaimLocation(claim);
    return {
      kind: claim.kind,
      action: claim.action,
      threatType: claim.threatType ?? null,
      role: claim.locationMention?.role ?? LocationMentionRole.TARGET,
      scopeType: target.scopeType,
      movementDirection: claim.movementDirection ?? null,
      infoHorizon: claim.infoHorizon ?? null,
      locationSource: claim.locationSource ?? ClaimLocationSource.CURRENT,
      contextRelation: claim.contextRelation ?? ClaimContextRelation.NONE,
      locationPlaceholder: target.regionId
        ? placeholderForRegion(locationPlaceholders, target.regionId)
        : null,
      contextRawMessageId: claim.contextRawMessageId ?? null,
      replyDepth: claim.replyDepth ?? null,
    };
  });

  return { claimSkeleton, locationPlaceholders };
}

export function claimSkeletonKey(skeleton: ClaimSkeletonItem[]): string {
  return JSON.stringify(skeleton.map(claimSkeletonKeyFields));
}

/** The fields of one skeleton item that take part in consensus grouping. */
export function claimSkeletonKeyFields(item: ClaimSkeletonItem) {
  return {
    kind: item.kind,
    action: item.action,
    threatType: item.threatType,
    role: item.role,
    scopeType: item.scopeType,
    movementDirection: item.movementDirection,
    infoHorizon: item.infoHorizon,
    locationSource: item.locationSource,
    contextRelation: item.contextRelation,
    locationPlaceholder: item.locationPlaceholder,
  };
}
