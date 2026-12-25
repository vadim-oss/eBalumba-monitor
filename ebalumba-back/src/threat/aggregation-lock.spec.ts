import { ThreatScope, ThreatType } from '../common/enums';
import { Signal } from './entities/signal.entity';
import {
  acquireAggregationLocks,
  mergeAggregationLocks,
  threatEventAggregationLocks,
  threatEventAggregationLocksOfSignal,
} from './aggregation-lock';

const key = (...parts: string[]) =>
  ['threat-event-aggregation', ...parts].join('|');

const STATE_KEY = key(ThreatType.STORM_WIND, ThreatScope.STATE, 'state-1');
const COMMUNITY_KEY = key(
  ThreatType.STORM_WIND,
  ThreatScope.COMMUNITY,
  'community-1',
);

describe('threatEventAggregationLocks', () => {
  it('locks a community exclusively and its state in shared mode', () => {
    expect(
      threatEventAggregationLocks({
        threatType: ThreatType.STORM_WIND,
        communityId: 'community-1',
        stateId: 'state-1',
      }),
    ).toEqual([
      { key: COMMUNITY_KEY, shared: false },
      { key: STATE_KEY, shared: true },
    ]);
  });

  it('locks a community without a known state on the community alone', () => {
    expect(
      threatEventAggregationLocks({
        threatType: ThreatType.STORM_WIND,
        communityId: 'community-1',
        stateId: null,
      }),
    ).toEqual([{ key: COMMUNITY_KEY, shared: false }]);
  });

  it('locks a state signal exclusively on the state key the community writers share', () => {
    const state = threatEventAggregationLocks({
      threatType: ThreatType.STORM_WIND,
      communityId: null,
      stateId: 'state-1',
    });
    const community = threatEventAggregationLocks({
      threatType: ThreatType.STORM_WIND,
      communityId: 'community-1',
      stateId: 'state-1',
    });

    expect(state).toEqual([{ key: STATE_KEY, shared: false }]);
    expect(community.map((lock) => lock.key)).toContain(STATE_KEY);
  });

  it('keeps communities and hazard types apart', () => {
    const exclusive = (communityId: string, threatType: ThreatType) =>
      threatEventAggregationLocks({
        threatType,
        communityId,
        stateId: 'state-1',
      }).find((lock) => !lock.shared)?.key;

    expect(exclusive('community-1', ThreatType.STORM_WIND)).not.toBe(
      exclusive('community-2', ThreatType.STORM_WIND),
    );
    expect(exclusive('community-1', ThreatType.STORM_WIND)).not.toBe(
      exclusive('community-1', ThreatType.FLOOD),
    );
  });

  it('uses a COUNTRY key that depends only on threatType and countryId', () => {
    expect(
      threatEventAggregationLocks({
        threatType: ThreatType.FLOOD,
        countryId: 'country-arcadia',
        communityId: null,
        stateId: null,
      }),
    ).toEqual([
      {
        key: key(ThreatType.FLOOD, ThreatScope.COUNTRY, 'country-arcadia'),
        shared: false,
      },
    ]);
  });

  it('has no lock for a signal without a place', () => {
    expect(
      threatEventAggregationLocks({
        threatType: ThreatType.FLOOD,
        communityId: null,
        stateId: null,
      }),
    ).toEqual([]);
  });

  it('builds the locks from a persisted Signal scope', () => {
    const signal = {
      threatType: ThreatType.STORM_WIND,
      communityIds: ['community-1'],
      stateIds: ['state-1'],
      districtIds: ['district-a'],
    } as Signal;

    expect(threatEventAggregationLocksOfSignal(signal)).toEqual([
      { key: COMMUNITY_KEY, shared: false },
      { key: STATE_KEY, shared: true },
    ]);
  });

  it('locks a district signal on the state key, since it may join community events of the district', () => {
    const signal = {
      threatType: ThreatType.STORM_WIND,
      communityIds: [],
      stateIds: ['state-1'],
      districtIds: ['district-a'],
    } as unknown as Signal;

    expect(threatEventAggregationLocksOfSignal(signal)).toEqual([
      { key: STATE_KEY, shared: false },
    ]);
  });
});

describe('mergeAggregationLocks', () => {
  it('sorts by key, removes duplicates and keeps the exclusive mode', () => {
    expect(
      mergeAggregationLocks([
        [
          { key: 'b', shared: true },
          { key: 'a', shared: true },
        ],
        [{ key: 'b', shared: false }],
        [{ key: 'a', shared: true }],
      ]),
    ).toEqual([
      { key: 'a', shared: true },
      { key: 'b', shared: false },
    ]);
  });
});

describe('acquireAggregationLocks', () => {
  it('takes shared locks with the shared advisory function, in order', async () => {
    const query = jest.fn(async () => []);

    await acquireAggregationLocks({ query } as never, [
      { key: 'a', shared: false },
      { key: 'b', shared: true },
    ]);

    expect(query.mock.calls).toEqual([
      ['SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', ['a']],
      [
        'SELECT pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))',
        ['b'],
      ],
    ]);
  });
});
