import type { Logger } from '@nestjs/common';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  ClaimRejectionReason,
  LocationMentionRole,
  SignalKind,
} from '../../common/enums';
import type {
  ProcessingState,
  RawMessageReplyContext,
} from '../../processing/state/processing-state';
import type { ResolvedClaim } from '../schemas/resolved-claim.schema';
import type { LinkedClaimItem } from '../schemas/claim-linking.schema';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import {
  hasClaimLocation,
  locationFromHit,
} from '../../processing/claims/location-from-hit';
import {
  LocationMentionRoleSource,
  resolveEffectiveLocationRole,
} from '../../processing/claims/location-mention-roles';
import type { LocationMentionOccurrence } from '../../processing/claims/location-mentions';
import { normalizeAliasPhrase } from '../../geo/location-alias-phrase';
import { rejectedLinkedClaim } from '../../processing/claims/rejected-claim';
import {
  exactReplyAncestor,
  regionIdAllowedForSource,
} from './claim-linking.context';

export interface AcceptedLinkedClaim {
  item: LinkedClaimItem;
  index: number;
  mention: LocationMentionOccurrence | null;
  hit: IndexedLocationPhrase | null;
  location: ResolvedClaim['location'];
  locationSource: ClaimLocationSource;
  contextRelation: ClaimContextRelation;
}

export type PreparedLinkedClaim =
  | { accepted: AcceptedLinkedClaim }
  | { rejected: ReturnType<typeof rejectedLinkedClaim> };

interface LinkContext {
  item: LinkedClaimItem;
  index: number;
  state: ProcessingState;
  locationSource: ClaimLocationSource;
  contextRelation: ClaimContextRelation;
}

type ResolvedLocation = Pick<
  AcceptedLinkedClaim,
  'mention' | 'hit' | 'location'
>;

export function prepareLinkedClaim(
  item: LinkedClaimItem,
  index: number,
  state: ProcessingState,
  allowedIds: Set<string>,
  logger: Logger,
): PreparedLinkedClaim {
  const ctx: LinkContext = {
    item,
    index,
    state,
    locationSource: item.locationSource ?? ClaimLocationSource.CURRENT,
    contextRelation: item.contextRelation ?? ClaimContextRelation.NONE,
  };
  const contractReason = contractRejection(ctx);
  if (contractReason != null) {
    return reject(ctx, contractReason);
  }
  const replyAncestor =
    ctx.locationSource === ClaimLocationSource.REPLY
      ? exactReplyAncestor(state, {
          contextRawMessageId: item.contextRawMessageId,
          replyDepth: item.replyDepth,
        })
      : null;
  const regionReason = regionRejection(ctx, allowedIds, replyAncestor);
  if (regionReason != null) {
    return reject(ctx, regionReason);
  }
  if (ctx.locationSource === ClaimLocationSource.DEFAULT) {
    return prepareDefaultClaim(ctx);
  }
  return prepareMentionClaim(ctx, replyAncestor, logger);
}

function reject(
  ctx: LinkContext,
  reason: ClaimRejectionReason,
): PreparedLinkedClaim {
  return {
    rejected: rejectedLinkedClaim({
      index: ctx.index,
      item: ctx.item,
      reason,
    }),
  };
}

function accept(
  ctx: LinkContext,
  resolved: ResolvedLocation,
): PreparedLinkedClaim {
  return {
    accepted: {
      item: ctx.item,
      index: ctx.index,
      ...resolved,
      locationSource: ctx.locationSource,
      contextRelation: ctx.contextRelation,
    },
  };
}

function contractRejection(ctx: LinkContext): ClaimRejectionReason | null {
  const { item, locationSource, contextRelation } = ctx;
  const fromReply = locationSource === ClaimLocationSource.REPLY;
  const withoutRelation = contextRelation === ClaimContextRelation.NONE;
  if (item.kind === SignalKind.THREAT && !item.threatType) {
    return ClaimRejectionReason.INVALID_SCHEMA;
  }
  if (fromReply && withoutRelation) {
    return ClaimRejectionReason.INVALID_SCHEMA;
  }
  if (
    !fromReply &&
    withoutRelation &&
    (item.replyDepth != null || item.contextRawMessageId != null)
  ) {
    return ClaimRejectionReason.INVALID_SCHEMA;
  }
  return namedContextRejection(ctx);
}

function namedContextRejection(ctx: LinkContext): ClaimRejectionReason | null {
  const { item, contextRelation } = ctx;
  if (
    contextRelation !== ClaimContextRelation.REROUTE &&
    contextRelation !== ClaimContextRelation.CONTINUATION
  ) {
    return null;
  }
  if (item.replyDepth == null || !item.contextRawMessageId) {
    return ClaimRejectionReason.INVALID_SCHEMA;
  }
  const named = exactReplyAncestor(ctx.state, {
    contextRawMessageId: item.contextRawMessageId,
    replyDepth: item.replyDepth,
  });
  return named ? null : ClaimRejectionReason.SOURCE_MISMATCH;
}

function regionRejection(
  ctx: LinkContext,
  allowedIds: Set<string>,
  replyAncestor: RawMessageReplyContext | null,
): ClaimRejectionReason | null {
  if (
    ctx.locationSource === ClaimLocationSource.REPLY &&
    replyAncestor == null
  ) {
    return ClaimRejectionReason.SOURCE_MISMATCH;
  }
  const regionId = ctx.item.regionId;
  if (!regionId) {
    return null;
  }
  if (!allowedIds.has(regionId)) {
    return ClaimRejectionReason.OUTSIDE_ALLOWLIST;
  }
  if (
    !regionIdAllowedForSource(
      ctx.state,
      ctx.locationSource,
      regionId,
      replyAncestor,
    )
  ) {
    return ClaimRejectionReason.SOURCE_MISMATCH;
  }
  return null;
}

function countryClaimLocationFor(
  state: ProcessingState,
  regionId: string | null,
) {
  return regionId && state.location.countryClaimLocation?.countryId === regionId
    ? state.location.countryClaimLocation
    : null;
}

function prepareDefaultClaim(ctx: LinkContext): PreparedLinkedClaim {
  const { item, state } = ctx;
  const defaultLocation =
    countryClaimLocationFor(state, item.regionId) ??
    state.location.defaultClaimLocation;
  if (
    item.unresolved ||
    !item.regionId ||
    !defaultLocation ||
    !hasClaimLocation(defaultLocation)
  ) {
    return reject(ctx, ClaimRejectionReason.LOCATION_NOT_RESOLVED);
  }
  return accept(ctx, {
    mention: null,
    hit: null,
    location: { ...defaultLocation },
  });
}

function prepareMentionClaim(
  ctx: LinkContext,
  replyAncestor: RawMessageReplyContext | null,
  logger: Logger,
): PreparedLinkedClaim {
  const { item, state } = ctx;
  const mentionPool =
    ctx.locationSource === ClaimLocationSource.REPLY
      ? (replyAncestor?.locationMentions ?? [])
      : state.extraction.locationMentions;
  const matched = matchLocationMentionForClaim(mentionPool, {
    regionId: item.regionId,
    locationMentionText: item.locationMentionText,
  });
  if (matched.ambiguousPathRoles) {
    logger.warn(
      JSON.stringify({
        event: 'claim_linking_role_conflict',
        regionId: item.regionId,
        reason: 'ambiguous_path_roles',
      }),
    );
    return reject(ctx, ClaimRejectionReason.ROLE_CONFLICT);
  }
  const mention = matched.mention;
  const roleReason = mentionRoleRejection(ctx, mention, logger);
  if (roleReason != null) {
    return reject(ctx, roleReason);
  }
  const hit = claimHitFor(ctx, mention);
  if (item.unresolved || !item.regionId || !hit) {
    return countryFallbackClaim(ctx, mention);
  }
  return accept(ctx, { mention, hit, location: locationFromHit(hit) });
}

function mentionRoleRejection(
  ctx: LinkContext,
  mention: LocationMentionOccurrence | null,
  logger: Logger,
): ClaimRejectionReason | null {
  const effective = resolveEffectiveLocationRole(
    mention,
    ctx.item.locationRole,
  );
  if (effective.conflict) {
    logger.warn(
      JSON.stringify({
        event: 'claim_linking_role_conflict',
        regionId: ctx.item.regionId,
        mentionRole: mention?.role ?? null,
        llmRole: ctx.item.locationRole ?? null,
      }),
    );
    return ClaimRejectionReason.ROLE_CONFLICT;
  }
  if (effective.role != null && effective.role !== LocationMentionRole.TARGET) {
    return ClaimRejectionReason.NON_TARGET;
  }
  return null;
}

function claimHitFor(
  ctx: LinkContext,
  mention: LocationMentionOccurrence | null,
): IndexedLocationPhrase | null {
  const { item, state } = ctx;
  const byRegion = (location: IndexedLocationPhrase) =>
    location.region.id === item.regionId;
  const currentHit =
    state.location.hits.find(byRegion) ??
    state.location.ambiguousHits.find(byRegion) ??
    null;
  return (
    mention?.candidates.find(byRegion) ??
    mention?.resolvedHit ??
    (ctx.locationSource === ClaimLocationSource.REPLY ? null : currentHit)
  );
}

function countryFallbackClaim(
  ctx: LinkContext,
  mention: LocationMentionOccurrence | null,
): PreparedLinkedClaim {
  const countryLocation = countryClaimLocationFor(ctx.state, ctx.item.regionId);
  if (!countryLocation || ctx.item.unresolved) {
    return reject(ctx, ClaimRejectionReason.LOCATION_NOT_RESOLVED);
  }
  return accept(ctx, {
    mention,
    hit: null,
    location: { ...countryLocation },
  });
}

export function matchLocationMentionForClaim(
  mentions: LocationMentionOccurrence[],
  input: { regionId: string | null; locationMentionText: string | null },
): {
  mention: LocationMentionOccurrence | null;
  ambiguousPathRoles: boolean;
} {
  if (!input.regionId) {
    return { mention: null, ambiguousPathRoles: false };
  }
  const byRegion = mentions.filter((mention) =>
    mentionHasRegion(mention, input.regionId),
  );
  if (byRegion.length === 0) {
    return { mention: null, ambiguousPathRoles: false };
  }
  let remaining = byRegion;
  if (input.locationMentionText) {
    const byText = byRegion.filter((mention) =>
      mentionTextEquals(mention, input.locationMentionText),
    );
    if (byText.length > 0) {
      remaining = byText;
    }
  }
  if (remaining.length === 1) {
    return { mention: remaining[0], ambiguousPathRoles: false };
  }
  const pathRoles = new Set(
    remaining
      .filter(
        (mention) =>
          mention.roleSource === LocationMentionRoleSource.PATH &&
          mention.role != null,
      )
      .map((mention) => mention.role),
  );
  if (pathRoles.size > 1) {
    return { mention: null, ambiguousPathRoles: true };
  }
  return { mention: remaining[0] ?? null, ambiguousPathRoles: false };
}

function mentionHasRegion(
  mention: LocationMentionOccurrence,
  regionId: string | null,
): boolean {
  if (!regionId) {
    return false;
  }
  if (mention.resolvedHit?.region.id === regionId) {
    return true;
  }
  return mention.candidates.some(
    (candidate) => candidate.region.id === regionId,
  );
}

function mentionTextEquals(
  mention: LocationMentionOccurrence,
  locationMentionText: string | null,
): boolean {
  if (!locationMentionText) {
    return false;
  }
  if (mention.text === locationMentionText) {
    return true;
  }
  return mention.normalizedPhrase === normalizeAliasPhrase(locationMentionText);
}
