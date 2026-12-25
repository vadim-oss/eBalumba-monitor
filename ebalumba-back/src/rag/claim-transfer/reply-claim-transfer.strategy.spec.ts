import { ClaimLocationSource, LocationMentionRole } from '../../common/enums';
import { replyClaimTransferStrategy as strategy } from './reply-claim-transfer.strategy';
import {
  allowlist,
  occurrence,
  PARENT_ID,
  placeholderMeta,
  skeletonItem,
  transferContext,
} from './testing/claim-transfer.fixture';

const GRANDPARENT_ID = 'raw-grandparent';

function replyOccurrence(rawMessageId: string, replyDepth: number, start = 0) {
  return occurrence({
    provenance: ClaimLocationSource.REPLY,
    rawMessageId,
    replyDepth,
    start,
    end: start + 8,
  });
}

const replyItem = {
  rawMessageId: PARENT_ID,
  depth: 1,
  regionIds: new Set(['community-riverton']),
};

function replyContext(
  meta = placeholderMeta('community-riverton', [replyOccurrence(PARENT_ID, 1)]),
) {
  return transferContext({
    item: skeletonItem({ locationSource: ClaimLocationSource.REPLY }),
    queryMeta: meta,
    allowlist: allowlist({ replyItems: [replyItem] }),
  });
}

describe('replyClaimTransferStrategy', () => {
  describe('mapTarget', () => {
    it('maps to the reply item the placeholder was read from', () => {
      expect(strategy.mapTarget(replyContext())).toEqual({
        ok: true,
        value: {
          regionId: 'community-riverton',
          replyProvenance: { rawMessageId: PARENT_ID, replyDepth: 1 },
        },
      });
    });

    it('rejects a placeholder with no reply occurrence as SOURCE_MISMATCH', () => {
      const context = replyContext(
        placeholderMeta('community-riverton', [occurrence()]),
      );
      expect(strategy.mapTarget(context)).toEqual({
        ok: false,
        reasons: ['SOURCE_MISMATCH'],
      });
    });

    it('rejects a reply message that is not in the allowlist', () => {
      const context = replyContext(
        placeholderMeta('community-riverton', [
          replyOccurrence(GRANDPARENT_ID, 2),
        ]),
      );
      expect(strategy.mapTarget(context)).toEqual({
        ok: false,
        reasons: ['ALLOWLIST'],
      });
    });

    it('rejects a region the reply item does not name', () => {
      const context = replyContext(
        placeholderMeta('community-millbrook', [replyOccurrence(PARENT_ID, 1)]),
      );
      expect(strategy.mapTarget(context)).toEqual({
        ok: false,
        reasons: ['ALLOWLIST'],
      });
    });
  });

  describe('locationMention', () => {
    const meta = placeholderMeta('community-riverton', [
      replyOccurrence(PARENT_ID, 1, 0),
      replyOccurrence(GRANDPARENT_ID, 2, 20),
      occurrence({ start: 40, end: 48 }),
    ]);

    it('prefers the occurrence in the antecedent reply message', () => {
      const context = replyContext(meta);
      expect(
        strategy.locationMention(context, {
          rawMessageId: GRANDPARENT_ID,
          replyDepth: 2,
        }),
      ).toMatchObject({ start: 20, end: 28 });
    });

    it('takes reply occurrences in order without an antecedent', () => {
      const context = replyContext(meta);
      expect(strategy.locationMention(context, null).start).toBe(0);
      expect(strategy.locationMention(context, null).start).toBe(20);
    });
  });

  it('builds the location from the scope only', () => {
    expect(
      strategy.location(replyContext(), 'community-riverton', {
        text: 'Riverton',
        start: 0,
        end: 8,
        role: LocationMentionRole.TARGET,
      }),
    ).toEqual({
      countryId: null,
      stateId: null,
      communityId: 'community-riverton',
      settlementId: null,
    });
  });
});
