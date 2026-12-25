import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { LocationAllowlist } from './local-experience-resolver';
import { validateGateClaims } from './local-resolution-claim-validation';

const COMMUNITY = 'community-port-aldin';
const SETTLEMENT = 'settlement-aldin-quay';

function claim(location: Partial<ResolvedClaim['location']>): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'Aldin Quay',
      start: 0,
      end: 10,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: null,
      communityId: null,
      settlementId: null,
      ...location,
    },
    evidenceText: 'storm over Aldin Quay',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 'LOCAL_RAG',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

function allowlist(currentRegionIds: string[]): LocationAllowlist {
  return {
    currentRegionIds: new Set(currentRegionIds),
    replyItems: [],
    defaultRegionId: null,
  };
}

describe('validateGateClaims allowlist target', () => {
  it('checks the most specific claim location: the settlement under its community', () => {
    const both = claim({ communityId: COMMUNITY, settlementId: SETTLEMENT });

    expect(validateGateClaims([both], allowlist([SETTLEMENT])).ok).toBe(true);
    expect(validateGateClaims([both], allowlist([COMMUNITY]))).toEqual({
      ok: false,
      claims: [],
      reasons: ['ALLOWLIST'],
    });
  });

  it('falls back to the community, then the state, when nothing finer is set', () => {
    expect(
      validateGateClaims(
        [claim({ stateId: 'state-southport', communityId: COMMUNITY })],
        allowlist([COMMUNITY]),
      ).ok,
    ).toBe(true);
    expect(
      validateGateClaims(
        [claim({ stateId: 'state-southport', communityId: COMMUNITY })],
        allowlist(['state-southport']),
      ).ok,
    ).toBe(false);
  });
});
