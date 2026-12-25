import {
  ClaimLocationSource,
  InfoHorizon,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatScope,
} from '../../common/enums';
import type { VerifiedExperienceHit } from '../verified-experience-hit';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { ClaimTransferStrategy } from './claim-transfer.strategy';
import { buildLocalClaim, type LocalClaimInput } from './local-claim.builder';
import {
  allowlist,
  CURRENT_ID,
  occurrence,
  placeholderMeta,
  skeletonItem,
} from './testing/claim-transfer.fixture';

function stubStrategy(
  overrides: Partial<ClaimTransferStrategy> = {},
): ClaimTransferStrategy {
  return {
    source: ClaimLocationSource.CURRENT,
    requiresQueryPlaceholder: true,
    mapTarget: jest.fn(() => ({
      ok: true as const,
      value: { regionId: 'community-riverton', replyProvenance: null },
    })),
    locationMention: jest.fn((context) => ({
      text: 'Riverton',
      start: 10,
      end: 18,
      role: context.item.role,
    })),
    location: jest.fn(() => ({
      countryId: null,
      stateId: null,
      communityId: 'community-riverton',
      settlementId: null,
    })),
    ...overrides,
  };
}

function input(overrides: Partial<LocalClaimInput> = {}): LocalClaimInput {
  return {
    index: 0,
    item: skeletonItem(),
    donorClaim: undefined,
    neighbourMap: {},
    queryMap: {
      COMMUNITY_1_1: placeholderMeta('community-riverton', [occurrence()]),
    },
    allowlist: allowlist({
      currentRegionIds: new Set(['community-riverton']),
    }),
    currentMessageText: '  Storm cell over Riverton  ',
    currentRawMessageId: CURRENT_ID,
    deterministicHints: [],
    mentionedModels: [],
    sourceWeight: 0.5,
    minConsensusScore: 0.9,
    neighbors: [],
    usedOccurrences: new Map(),
    ...overrides,
  };
}

describe('buildLocalClaim', () => {
  it('assembles the claim from the strategy mapping and the current text', () => {
    const location = jest.fn(() => ({
      countryId: null,
      stateId: null,
      communityId: 'community-riverton',
      settlementId: null,
    }));
    const strategy = stubStrategy({ location });
    const result = buildLocalClaim(strategy, input());
    expect(result).toMatchObject({
      ok: true,
      placeholder: 'COMMUNITY_1_1',
      claim: {
        index: 0,
        evidenceText: 'Storm cell over Riverton',
        locationMention: { text: 'Riverton', start: 10, end: 18 },
        location: { communityId: 'community-riverton' },
        locationSource: ClaimLocationSource.CURRENT,
        locationConfidence: 0.9,
        relationConfidence: 0.9,
        replyDepth: null,
        contextRawMessageId: null,
      },
    });
    expect(location).toHaveBeenCalledWith(
      expect.anything(),
      'community-riverton',
      expect.objectContaining({ start: 10 }),
    );
  });

  it('rejects a placeholder the current message does not map as EXTRA_LOC', () => {
    const mapTarget = jest.fn();
    const result = buildLocalClaim(
      stubStrategy({ mapTarget }),
      input({ queryMap: {} }),
    );
    expect(result).toEqual({ ok: false, reasons: ['EXTRA_LOC'] });
    expect(mapTarget).not.toHaveBeenCalled();
  });

  it('lets a strategy that does not require the mapping go on', () => {
    const strategy = stubStrategy({ requiresQueryPlaceholder: false });
    expect(buildLocalClaim(strategy, input({ queryMap: {} })).ok).toBe(true);
  });

  it('rejects a placeholder seen only with another source', () => {
    const result = buildLocalClaim(
      stubStrategy(),
      input({
        queryMap: {
          COMMUNITY_1_1: placeholderMeta('community-riverton', [
            occurrence({ provenance: ClaimLocationSource.REPLY }),
          ]),
        },
      }),
    );
    expect(result).toEqual({ ok: false, reasons: ['LOC_PROVENANCE_MISMATCH'] });
  });

  it('returns the strategy rejection unchanged', () => {
    const locationMention = jest.fn();
    const strategy = stubStrategy({
      mapTarget: () => ({ ok: false, reasons: ['ALLOWLIST'] }),
      locationMention,
    });
    expect(buildLocalClaim(strategy, input())).toEqual({
      ok: false,
      reasons: ['ALLOWLIST'],
    });
    expect(locationMention).not.toHaveBeenCalled();
  });

  it('rejects a donor direction that contradicts the deterministic hint', () => {
    const item = skeletonItem({ movementDirection: MovementDirection.WEST });
    const hint = {
      kind: item.kind,
      action: item.action,
      threatType: item.threatType,
      movementDirection: MovementDirection.EAST,
    } as ResolvedClaim;
    expect(
      buildLocalClaim(
        stubStrategy(),
        input({ item, deterministicHints: [hint] }),
      ),
    ).toEqual({ ok: false, reasons: ['MOVEMENT_DIRECTION_CONFLICT'] });
  });

  it('takes the hint direction and confidences when the skeleton has none', () => {
    const item = skeletonItem({ scopeType: ThreatScope.COMMUNITY });
    const hint = {
      kind: item.kind,
      action: item.action,
      threatType: item.threatType,
      movementDirection: MovementDirection.NORTH,
      locationConfidence: 0.7,
      threatConfidence: 0.6,
    } as ResolvedClaim;
    const result = buildLocalClaim(
      stubStrategy(),
      input({ item, deterministicHints: [hint] }),
    );
    expect(result).toMatchObject({
      ok: true,
      claim: {
        movementDirection: MovementDirection.NORTH,
        locationConfidence: 0.7,
        threatConfidence: 0.6,
      },
    });
  });

  it('records the reply message a REPLY strategy mapped to', () => {
    const strategy = stubStrategy({
      source: ClaimLocationSource.REPLY,
      mapTarget: () => ({
        ok: true,
        value: {
          regionId: 'community-riverton',
          replyProvenance: { rawMessageId: 'raw-parent', replyDepth: 1 },
        },
      }),
    });
    const result = buildLocalClaim(
      strategy,
      input({
        item: skeletonItem({ locationSource: ClaimLocationSource.REPLY }),
        queryMap: {
          COMMUNITY_1_1: placeholderMeta('community-riverton', [
            occurrence({ provenance: ClaimLocationSource.REPLY }),
          ]),
        },
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      claim: { replyDepth: 1, contextRawMessageId: 'raw-parent' },
    });
  });
});

describe('buildLocalClaim INFO time window', () => {
  const infoItem = skeletonItem({
    kind: SignalKind.INFO,
    threatType: null,
    scopeType: ThreatScope.STATE,
    infoHorizon: InfoHorizon.SHORT_LIVED,
  });

  function infoClaim(window: [number, number] | null): ResolvedClaim {
    return {
      kind: SignalKind.INFO,
      action: ThreatAction.START,
      threatType: null,
      infoHorizon: InfoHorizon.SHORT_LIVED,
      earliestMinutes: window?.[0] ?? null,
      latestMinutes: window?.[1] ?? null,
    } as ResolvedClaim;
  }

  /** The deterministic hint of an advisory: rules leave its action UNKNOWN. */
  function advisoryHint(window: [number, number] | null): ResolvedClaim {
    return {
      ...infoClaim(window),
      action: ThreatAction.UNKNOWN,
      infoHorizon: InfoHorizon.LONG_LIVED,
    };
  }

  function neighbour(claim: ResolvedClaim): VerifiedExperienceHit {
    return {
      experienceId: 'exp-1',
      score: 0.97,
      resolvedClaims: [claim],
    } as VerifiedExperienceHit;
  }

  it('carries the window the current extraction parsed (UNKNOWN-action INFO hint)', () => {
    const result = buildLocalClaim(
      stubStrategy(),
      input({
        item: infoItem,
        donorClaim: infoClaim([0, 360]),
        deterministicHints: [advisoryHint([0, 180])],
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      claim: {
        kind: SignalKind.INFO,
        action: ThreatAction.START,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        earliestMinutes: 0,
        latestMinutes: 180,
      },
    });
  });

  it('refuses when the donor had a window the current extraction did not find', () => {
    expect(
      buildLocalClaim(
        stubStrategy(),
        input({
          item: infoItem,
          donorClaim: infoClaim([0, 360]),
          deterministicHints: [advisoryHint(null)],
        }),
      ),
    ).toEqual({ ok: false, reasons: ['INFO_WINDOW_UNREPRODUCED'] });
  });

  it('refuses when another agreeing neighbour had a window', () => {
    expect(
      buildLocalClaim(
        stubStrategy(),
        input({
          item: infoItem,
          donorClaim: infoClaim(null),
          neighbors: [
            neighbour(infoClaim(null)),
            neighbour(infoClaim([0, 60])),
          ],
        }),
      ),
    ).toEqual({ ok: false, reasons: ['INFO_WINDOW_UNREPRODUCED'] });
  });

  it('transfers an INFO claim without a window when no neighbour had one', () => {
    expect(
      buildLocalClaim(
        stubStrategy(),
        input({
          item: infoItem,
          donorClaim: infoClaim(null),
          neighbors: [neighbour(infoClaim(null))],
        }),
      ),
    ).toMatchObject({
      ok: true,
      claim: { earliestMinutes: null, latestMinutes: null },
    });
  });

  it('does not let an UNKNOWN-action hint match a THREAT item', () => {
    const item = skeletonItem({ movementDirection: null });
    const hint = {
      kind: item.kind,
      action: ThreatAction.UNKNOWN,
      threatType: item.threatType,
      movementDirection: MovementDirection.NORTH,
    } as ResolvedClaim;
    expect(
      buildLocalClaim(
        stubStrategy(),
        input({ item, deterministicHints: [hint] }),
      ),
    ).toMatchObject({ ok: true, claim: { movementDirection: null } });
  });
});
