import {
  ClaimContextRelation,
  ClaimLocationSource,
  RegionType,
  ThreatScope,
} from '../../common/enums';
import type {
  ProcessingState,
  RawMessageReplyContext,
} from '../../processing/state/processing-state';
import type { LocationMentionOccurrence } from '../../processing/claims/location-mentions';

export interface ReplyHint {
  contextRawMessageId?: string | null;
  replyDepth?: number | null;
}

export interface ReplyProvenance {
  replyDepth: number | null;
  contextRawMessageId: string | null;
}

export function allowedRegionIds(state: ProcessingState): Set<string> {
  const ids = currentRegionIds(state);
  for (const id of replyRegionIds(state)) {
    ids.add(id);
  }
  if (state.message.defaultRegionId) {
    ids.add(state.message.defaultRegionId);
  }
  return ids;
}

export function regionIdAllowedForSource(
  state: ProcessingState,
  source: ClaimLocationSource,
  regionId: string,
  replyAncestor: RawMessageReplyContext | null,
): boolean {
  if (source === ClaimLocationSource.CURRENT) {
    return currentRegionIds(state).has(regionId);
  }
  if (source === ClaimLocationSource.REPLY) {
    return ancestorHasRegion(replyAncestor, regionId);
  }
  return state.message.defaultRegionId === regionId;
}

function currentRegionIds(state: ProcessingState): Set<string> {
  const ids = new Set<string>();
  for (const mention of state.extraction.locationMentions) {
    for (const hit of mention.candidates) {
      ids.add(hit.region.id);
    }
  }
  for (const hit of [...state.location.hits, ...state.location.ambiguousHits]) {
    ids.add(hit.region.id);
  }
  if (
    hasCountryScopeEvidence(state) &&
    state.location.countryClaimLocation?.countryId
  ) {
    ids.add(state.location.countryClaimLocation.countryId);
  }
  return ids;
}

function hasCountryScopeEvidence(state: ProcessingState): boolean {
  if (
    state.extraction.threatMentions.some(
      (mention) => mention.scopeHint === ThreatScope.COUNTRY,
    )
  ) {
    return true;
  }
  for (const mention of state.extraction.locationMentions) {
    for (const hit of mention.candidates) {
      if (hit.region.type === RegionType.COUNTRY) {
        return true;
      }
    }
  }
  for (const hit of [...state.location.hits, ...state.location.ambiguousHits]) {
    if (hit.region.type === RegionType.COUNTRY) {
      return true;
    }
  }
  return false;
}

function replyLocationMentions(
  state: ProcessingState,
): LocationMentionOccurrence[] {
  return state.reply.chain.flatMap((item) => item.locationMentions ?? []);
}

function replyRegionIds(state: ProcessingState): Set<string> {
  const ids = new Set<string>();
  for (const mention of replyLocationMentions(state)) {
    for (const hit of mention.candidates) {
      ids.add(hit.region.id);
    }
  }
  return ids;
}

export function replyProvenance(
  state: ProcessingState,
  item: ReplyHint,
  locationSource: ClaimLocationSource,
  contextRelation: ClaimContextRelation,
): ReplyProvenance {
  if (locationSource === ClaimLocationSource.REPLY) {
    return {
      replyDepth: item.replyDepth ?? null,
      contextRawMessageId: item.contextRawMessageId ?? null,
    };
  }
  if (contextRelation === ClaimContextRelation.NONE) {
    return { replyDepth: null, contextRawMessageId: null };
  }
  const named = exactReplyAncestor(state, item);
  if (named) {
    return {
      replyDepth: named.depth,
      contextRawMessageId: named.rawMessageId,
    };
  }
  return {
    replyDepth: item.replyDepth ?? null,
    contextRawMessageId: item.contextRawMessageId ?? null,
  };
}

export function exactReplyAncestor(
  state: ProcessingState,
  hint: ReplyHint,
): RawMessageReplyContext | null {
  if (!hint.contextRawMessageId || hint.replyDepth == null) {
    return null;
  }
  return (
    state.reply.chain.find(
      (item) =>
        item.rawMessageId === hint.contextRawMessageId &&
        item.depth === hint.replyDepth,
    ) ?? null
  );
}

function ancestorHasRegion(
  ancestor: RawMessageReplyContext | null,
  regionId: string,
): boolean {
  if (!ancestor) {
    return false;
  }
  return (ancestor.locationMentions ?? []).some((mention) =>
    mention.candidates.some((hit) => hit.region.id === regionId),
  );
}
