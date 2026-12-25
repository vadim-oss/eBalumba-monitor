import { ClaimLocationSource, ThreatScope } from '../../common/enums';
import { defaultClaimTransferStrategy as strategy } from './default-claim-transfer.strategy';
import {
  allowlist,
  placeholderMeta,
  skeletonItem,
  transferContext,
} from './testing/claim-transfer.fixture';

function defaultContext(
  locationPlaceholder: string | null,
  defaultRegionId: string | null,
  queryRegionId?: string,
) {
  const item = skeletonItem({
    locationSource: ClaimLocationSource.DEFAULT,
    scopeType: ThreatScope.STATE,
    locationPlaceholder,
  });
  return transferContext({
    item,
    queryMeta:
      queryRegionId !== undefined
        ? placeholderMeta(queryRegionId, [])
        : undefined,
    allowlist: allowlist({ defaultRegionId }),
  });
}

describe('defaultClaimTransferStrategy', () => {
  it('accepts an unmapped placeholder', () => {
    expect(strategy.requiresQueryPlaceholder).toBe(false);
  });

  it('maps an item without a placeholder to the default region', () => {
    expect(strategy.mapTarget(defaultContext(null, 'state-north'))).toEqual({
      ok: true,
      value: { regionId: 'state-north', replyProvenance: null },
    });
  });

  it('accepts a mapped placeholder only when it is the default region', () => {
    expect(
      strategy.mapTarget(
        defaultContext('COMMUNITY_1_1', 'state-north', 'state-north'),
      ).ok,
    ).toBe(true);
    expect(
      strategy.mapTarget(
        defaultContext('COMMUNITY_1_1', 'state-north', 'state-south'),
      ),
    ).toEqual({ ok: false, reasons: ['ALLOWLIST'] });
  });

  it('rejects when the source has no default region', () => {
    expect(strategy.mapTarget(defaultContext(null, null))).toEqual({
      ok: false,
      reasons: ['ALLOWLIST'],
    });
  });

  it('gives an empty mention and a scope-only location', () => {
    const context = defaultContext(null, 'state-north');
    const mention = strategy.locationMention(context, null);
    expect(mention).toEqual({
      text: null,
      start: null,
      end: null,
      role: context.item.role,
    });
    expect(context.usedOccurrences.size).toBe(0);
    expect(strategy.location(context, 'state-north', mention)).toEqual({
      countryId: null,
      stateId: 'state-north',
      communityId: null,
      settlementId: null,
    });
  });
});
