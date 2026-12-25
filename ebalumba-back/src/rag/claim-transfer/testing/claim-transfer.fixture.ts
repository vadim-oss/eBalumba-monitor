import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../../../common/enums';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMeta,
  LocationPlaceholderOccurrence,
} from '../../claim-skeleton';
import type {
  ClaimTransferContext,
  LocationAllowlist,
} from '../claim-transfer.strategy';

export const CURRENT_ID = 'raw-current';
export const PARENT_ID = 'raw-parent';

export function skeletonItem(
  overrides: Partial<ClaimSkeletonItem> = {},
): ClaimSkeletonItem {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM,
    role: LocationMentionRole.TARGET,
    scopeType: ThreatScope.COMMUNITY,
    movementDirection: null,
    infoHorizon: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    locationPlaceholder: 'COMMUNITY_1_1',
    ...overrides,
  };
}

export function occurrence(
  overrides: Partial<LocationPlaceholderOccurrence> = {},
): LocationPlaceholderOccurrence {
  return {
    mentionText: 'Riverton',
    start: 10,
    end: 18,
    provenance: ClaimLocationSource.CURRENT,
    rawMessageId: CURRENT_ID,
    replyDepth: null,
    ...overrides,
  };
}

export function placeholderMeta(
  regionId: string | null,
  occurrences: LocationPlaceholderOccurrence[],
): LocationPlaceholderMeta {
  return { regionId, occurrences };
}

export function allowlist(
  overrides: Partial<LocationAllowlist> = {},
): LocationAllowlist {
  return {
    currentRegionIds: new Set<string>(),
    replyItems: [],
    defaultRegionId: null,
    ...overrides,
  };
}

export function transferContext(
  overrides: Partial<ClaimTransferContext> = {},
): ClaimTransferContext {
  const item = overrides.item ?? skeletonItem();
  return {
    item,
    placeholder: item.locationPlaceholder,
    queryMeta: undefined,
    allowlist: allowlist(),
    currentRawMessageId: CURRENT_ID,
    deterministicHints: [],
    usedOccurrences: new Map(),
    ...overrides,
  };
}
