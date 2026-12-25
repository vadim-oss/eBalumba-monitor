import {
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import {
  infoEventAggregationLockKey,
  infoEventIdentity,
} from './info-aggregation.service';
import {
  INFO_SHORT_LIVED_TTL_MINUTES,
  infoHorizonTtlMinutes,
} from './info-horizon';
import { isEvidenceTtlExpired } from './evidence-time';

function infoSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: 'info-1',
    kind: SignalKind.INFO,
    threatType: ThreatType.FLOOD_COASTAL,
    action: ThreatAction.UNKNOWN,
    infoHorizon: InfoHorizon.SHORT_LIVED,
    countryIds: ['country-arcadia'],
    stateIds: [],
    communityIds: [],
    mentionedModels: ['StormTracker-3'],
    ...overrides,
  } as Signal;
}

describe('infoEventIdentity', () => {
  it('identifies COUNTRY INFO by countryId without state/community', () => {
    expect(infoEventIdentity(infoSignal())).toEqual({
      horizon: InfoHorizon.SHORT_LIVED,
      scopeType: ThreatScope.COUNTRY,
      countryId: 'country-arcadia',
      stateId: null,
    });
  });

  it('identifies STATE INFO when a state is present', () => {
    expect(
      infoEventIdentity(
        infoSignal({
          countryIds: ['country-arcadia'],
          stateIds: ['state-southport'],
        }),
      ),
    ).toEqual({
      horizon: InfoHorizon.SHORT_LIVED,
      scopeType: ThreatScope.STATE,
      countryId: 'country-arcadia',
      stateId: 'state-southport',
    });
  });

  it('uses separate lock keys for SHORT and LONG horizons of the same target', () => {
    const short = infoEventIdentity(infoSignal())!;
    const long = infoEventIdentity(
      infoSignal({ infoHorizon: InfoHorizon.LONG_LIVED }),
    )!;
    expect(infoEventAggregationLockKey(short)).not.toBe(
      infoEventAggregationLockKey(long),
    );
  });
});

describe('INFO backfill TTL', () => {
  it('does not revive SHORT INFO whose publishedAt is already past 60 minutes', () => {
    const publishedAt = new Date('2026-01-01T00:00:00.000Z');
    const now = new Date('2026-01-01T02:00:00.000Z');
    expect(
      isEvidenceTtlExpired(
        publishedAt,
        infoHorizonTtlMinutes(InfoHorizon.SHORT_LIVED),
        now,
      ),
    ).toBe(true);
    expect(INFO_SHORT_LIVED_TTL_MINUTES).toBe(60);
  });
});
