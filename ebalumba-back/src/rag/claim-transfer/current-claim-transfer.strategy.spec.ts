import {
  ClaimLocationSource,
  LocationMentionRole,
  ThreatScope,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { currentClaimTransferStrategy as strategy } from './current-claim-transfer.strategy';
import {
  allowlist,
  CURRENT_ID,
  occurrence,
  PARENT_ID,
  placeholderMeta,
  skeletonItem,
  transferContext,
} from './testing/claim-transfer.fixture';

function hint(overrides: {
  communityId: string;
  stateId: string | null;
  countryId: string | null;
  start: number;
  end: number;
  settlementId?: string | null;
  locationSource?: ClaimLocationSource;
}): ResolvedClaim {
  return {
    locationSource: overrides.locationSource ?? ClaimLocationSource.CURRENT,
    location: {
      communityId: overrides.communityId,
      stateId: overrides.stateId,
      countryId: overrides.countryId,
      settlementId: overrides.settlementId ?? null,
    },
    locationMention: {
      text: 'Riverton',
      start: overrides.start,
      end: overrides.end,
    },
  } as ResolvedClaim;
}

describe('currentClaimTransferStrategy', () => {
  describe('mapTarget', () => {
    it('maps the placeholder to a region the current message resolved', () => {
      const context = transferContext({
        queryMeta: placeholderMeta('community-riverton', [occurrence()]),
        allowlist: allowlist({
          currentRegionIds: new Set(['community-riverton']),
        }),
      });
      expect(strategy.mapTarget(context)).toEqual({
        ok: true,
        value: { regionId: 'community-riverton', replyProvenance: null },
      });
    });

    it('rejects a region only the reply chain names', () => {
      const context = transferContext({
        queryMeta: placeholderMeta('community-riverton', [occurrence()]),
        allowlist: allowlist({
          replyItems: [
            {
              rawMessageId: PARENT_ID,
              depth: 1,
              regionIds: new Set(['community-riverton']),
            },
          ],
        }),
      });
      expect(strategy.mapTarget(context)).toEqual({
        ok: false,
        reasons: ['ALLOWLIST'],
      });
    });

    it('rejects an item without a placeholder', () => {
      const item = skeletonItem({ locationPlaceholder: null });
      const context = transferContext({
        item,
        allowlist: allowlist({ defaultRegionId: 'state-north' }),
      });
      expect(strategy.mapTarget(context)).toEqual({
        ok: false,
        reasons: ['ALLOWLIST'],
      });
    });
  });

  describe('locationMention', () => {
    it('takes the current-message occurrence, not a reply occurrence', () => {
      const context = transferContext({
        queryMeta: placeholderMeta('community-riverton', [
          occurrence({
            provenance: ClaimLocationSource.REPLY,
            rawMessageId: PARENT_ID,
            replyDepth: 1,
            start: 0,
            end: 8,
          }),
          occurrence({ start: 30, end: 38 }),
        ]),
      });
      expect(strategy.locationMention(context, null)).toEqual({
        text: 'Riverton',
        start: 30,
        end: 38,
        role: context.item.role,
      });
    });

    it('gives repeated items the next occurrence, then keeps the last', () => {
      const context = transferContext({
        queryMeta: placeholderMeta('community-riverton', [
          occurrence({ start: 5, end: 13 }),
          occurrence({ start: 40, end: 48 }),
        ]),
      });
      const starts = [1, 2, 3].map(
        () => strategy.locationMention(context, null).start,
      );
      expect(starts).toEqual([5, 40, 40]);
    });

    it('never copies a placeholder label as mention text', () => {
      const context = transferContext({
        queryMeta: placeholderMeta('community-riverton', [
          occurrence({
            mentionText: 'COMMUNITY_1_1',
            rawMessageId: CURRENT_ID,
          }),
        ]),
      });
      expect(strategy.locationMention(context, null).text).toBeNull();
    });
  });

  describe('location', () => {
    const mention = {
      text: 'Riverton',
      start: 10,
      end: 18,
      role: LocationMentionRole.TARGET,
    };

    it('adds state and country from a trusted hint on the same span', () => {
      const context = transferContext({
        deterministicHints: [
          hint({
            communityId: 'community-riverton',
            stateId: 'state-north',
            countryId: 'country-arcadia',
            start: 10,
            end: 18,
          }),
        ],
      });
      expect(strategy.location(context, 'community-riverton', mention)).toEqual(
        {
          countryId: 'country-arcadia',
          stateId: 'state-north',
          communityId: 'community-riverton',
          settlementId: null,
        },
      );
    });

    it('keeps the community alone when hints disagree on the parents', () => {
      const context = transferContext({
        deterministicHints: [
          hint({
            communityId: 'community-riverton',
            stateId: 'state-north',
            countryId: 'country-arcadia',
            start: 10,
            end: 18,
          }),
          hint({
            communityId: 'community-riverton',
            stateId: 'state-south',
            countryId: 'country-arcadia',
            start: 10,
            end: 18,
          }),
        ],
      });
      expect(strategy.location(context, 'community-riverton', mention)).toEqual(
        {
          countryId: null,
          stateId: null,
          communityId: 'community-riverton',
          settlementId: null,
        },
      );
    });

    it('ignores a hint on another span and non-community scopes', () => {
      const offSpan = transferContext({
        deterministicHints: [
          hint({
            communityId: 'community-riverton',
            stateId: 'state-north',
            countryId: 'country-arcadia',
            start: 50,
            end: 58,
          }),
        ],
      });
      expect(
        strategy.location(offSpan, 'community-riverton', mention).stateId,
      ).toBeNull();
      const stateScope = transferContext({
        item: skeletonItem({ scopeType: ThreatScope.STATE }),
      });
      expect(strategy.location(stateScope, 'state-north', mention)).toEqual({
        countryId: null,
        stateId: 'state-north',
        communityId: null,
        settlementId: null,
      });
    });
  });
});
