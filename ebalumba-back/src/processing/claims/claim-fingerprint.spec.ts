import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { claimFingerprint } from './claim-fingerprint';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

function claim(overrides: Partial<ResolvedClaim> = {}): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'port aldin',
      start: 19,
      end: 29,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: 'state-1',
      communityId: 'community-1',
      settlementId: null,
    },
    evidenceText: 'tornado heading to port aldin',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0.6,
    reasoningSummary: 'rule',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
    ...overrides,
  };
}

describe('claimFingerprint', () => {
  it('changes when contextRelation or reply provenance change', () => {
    const base = claim();
    const additional = claim({
      locationSource: ClaimLocationSource.REPLY,
      contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
      contextRawMessageId: 'parent-1',
      replyDepth: 1,
    });
    const reroute = claim({
      contextRelation: ClaimContextRelation.REROUTE,
      contextRawMessageId: 'parent-1',
      replyDepth: 1,
    });
    expect(claimFingerprint(base)).not.toBe(claimFingerprint(additional));
    expect(claimFingerprint(additional)).not.toBe(claimFingerprint(reroute));
  });

  it('changes when evidenceText changes', () => {
    expect(claimFingerprint(claim())).not.toBe(
      claimFingerprint(
        claim({ evidenceText: 'tornado heading to port aldin, updated' }),
      ),
    );
  });
});
