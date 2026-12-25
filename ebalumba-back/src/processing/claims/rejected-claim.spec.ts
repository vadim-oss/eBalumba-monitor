import {
  ClaimContextRelation,
  ClaimLocationSource,
  ClaimRejectionReason,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import {
  rejectedInvalidSchemaClaim,
  rejectedLinkedClaim,
  stripSecrets,
} from './rejected-claim';

describe('rejected claim snapshots', () => {
  it('strips thoughtSignature and other secrets from invalid schema payloads', () => {
    const snapshot = rejectedInvalidSchemaClaim(0, {
      thoughtSignature: 'secret-signature',
      thought_signature: 'also-secret',
      apiKey: 'sk-test',
      claims: [{ regionId: 'region-1', authorization: 'Bearer x' }],
    });
    expect(snapshot.rejectionReason).toBe(ClaimRejectionReason.INVALID_SCHEMA);
    expect(JSON.stringify(snapshot)).not.toMatch(/thoughtSignature/i);
    expect(JSON.stringify(snapshot)).not.toMatch(/apiKey/i);
    expect(JSON.stringify(snapshot)).not.toMatch(/Bearer/i);
    expect(snapshot.claim).toEqual({
      claims: [{ regionId: 'region-1' }],
    });
  });

  it('keeps structured claim fields without copying unknown secret keys', () => {
    const snapshot = rejectedLinkedClaim({
      index: 2,
      reason: ClaimRejectionReason.OUTSIDE_ALLOWLIST,
      item: {
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_WIND,
        locationMentionText: 'port aldin',
        regionId: 'outside',
        evidenceText: 'tornado',
        relationConfidence: 0.4,
        reasoningSummary: 'guess',
        unresolved: false,
        locationRole: LocationMentionRole.TARGET,
        locationSource: ClaimLocationSource.REPLY,
        contextRelation: ClaimContextRelation.REROUTE,
        mentionedModels: [],
      },
    });
    expect(snapshot.index).toBe(2);
    expect(snapshot.rejectionReason).toBe(
      ClaimRejectionReason.OUTSIDE_ALLOWLIST,
    );
    expect(snapshot.regionId).toBe('outside');
    expect(snapshot.locationSource).toBe(ClaimLocationSource.REPLY);
    expect(snapshot.contextRelation).toBe(ClaimContextRelation.REROUTE);
    expect(snapshot.claim).toMatchObject({
      regionId: 'outside',
      locationSource: ClaimLocationSource.REPLY,
    });
    expect(snapshot.claim).not.toHaveProperty('thoughtSignature');
  });

  it('recursively drops secret keys from nested objects', () => {
    expect(
      stripSecrets({
        cookie: 'sid',
        nested: { api_key: 'hidden', keep: 1 },
      }),
    ).toEqual({ nested: { keep: 1 } });
  });
});
