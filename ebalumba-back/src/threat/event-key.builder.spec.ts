import { ThreatScope, ThreatType } from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { AggregationLock } from './aggregation-lock';
import { EventKeyBuilder } from './event-key.builder';

function signal(overrides: Partial<Signal>): Signal {
  return {
    id: 'signal-1',
    threatType: ThreatType.STORM_TORNADO,
    countryIds: ['arcadia'],
    stateIds: ['northfield'],
    communityIds: [],
    districtIds: [],
    ...overrides,
  } as Signal;
}

function recordingQuery() {
  const clauses: Array<{ sql: string; params?: Record<string, unknown> }> = [];
  const qb = {
    andWhere(sql: string, params?: Record<string, unknown>) {
      clauses.push({ sql, params });
      return qb;
    },
  };
  return { qb: qb as never, clauses };
}

describe('EventKeyBuilder', () => {
  describe('scopeOf', () => {
    it('uses the community when the signal names one', () => {
      expect(
        EventKeyBuilder.scopeOf(
          signal({ communityIds: ['riverton'], districtIds: ['north-d1'] }),
        ),
      ).toEqual({
        scopeType: ThreatScope.COMMUNITY,
        countryId: 'arcadia',
        stateId: 'northfield',
        communityId: 'riverton',
        districtId: 'north-d1',
      });
    });

    it('falls back to the state with its district', () => {
      expect(
        EventKeyBuilder.scopeOf(signal({ districtIds: ['north-d1'] })),
      ).toEqual({
        scopeType: ThreatScope.STATE,
        countryId: 'arcadia',
        stateId: 'northfield',
        communityId: null,
        districtId: 'north-d1',
      });
    });

    it('falls back to the country without district', () => {
      expect(
        EventKeyBuilder.scopeOf(
          signal({ stateIds: [], districtIds: ['north-d1'] }),
        ),
      ).toEqual({
        scopeType: ThreatScope.COUNTRY,
        countryId: 'arcadia',
        stateId: null,
        communityId: null,
        districtId: null,
      });
    });

    it('returns null without any region', () => {
      expect(
        EventKeyBuilder.scopeOf(signal({ countryIds: [], stateIds: [] })),
      ).toBeNull();
    });
  });

  describe('locks', () => {
    /** Two lock sets exclude each other when a key is exclusive in either. */
    const conflict = (left: AggregationLock[], right: AggregationLock[]) =>
      left.some((lock) =>
        right.some(
          (other) => other.key === lock.key && !(other.shared && lock.shared),
        ),
      );
    const eventOf = (source: Signal) =>
      ({
        threatType: source.threatType,
        ...EventKeyBuilder.scopeOf(source),
      }) as ThreatEvent;

    it.each([
      ['community', { communityIds: ['riverton'] }],
      ['state', {}],
      ['district', { districtIds: ['north-d1'] }],
      ['country', { stateIds: [] }],
    ])(
      'gives an event created from a %s signal the signal locks',
      (_, overrides: Partial<Signal>) => {
        const source = signal(overrides);
        expect(EventKeyBuilder.locksOfEvent(eventOf(source))).toEqual(
          EventKeyBuilder.locksOfSignal(source),
        );
      },
    );

    it.each([
      ['a state signal', {}],
      ['a district signal of that district', { districtIds: ['north-d1'] }],
      ['a community signal of that community', { communityIds: ['riverton'] }],
    ])(
      'makes %s, which may join a community event, conflict with its writers',
      (_, overrides: Partial<Signal>) => {
        const community = eventOf(
          signal({ communityIds: ['riverton'], districtIds: ['north-d1'] }),
        );
        expect(
          conflict(
            EventKeyBuilder.locksOfSignal(signal(overrides)),
            EventKeyBuilder.locksOfEvent(community),
          ),
        ).toBe(true);
      },
    );

    it('lets community signals of different communities of one state run side by side', () => {
      expect(
        conflict(
          EventKeyBuilder.locksOfSignal(signal({ communityIds: ['riverton'] })),
          EventKeyBuilder.locksOfSignal(
            signal({ communityIds: ['millbrook'] }),
          ),
        ),
      ).toBe(false);
    });

    it('merges lock sets in one key order', () => {
      const merged = EventKeyBuilder.mergedLocks([
        EventKeyBuilder.locksOfSignal(signal({})),
        EventKeyBuilder.locksOfSignal(signal({ communityIds: ['riverton'] })),
      ]);
      const keys = merged.map((lock) => lock.key);
      expect(keys).toEqual([...keys].sort());
      expect(merged.every((lock) => !lock.shared)).toBe(true);
    });
  });

  describe('applyMatchFilter', () => {
    it('matches a community signal on its community only', () => {
      const { qb, clauses } = recordingQuery();
      EventKeyBuilder.applyMatchFilter(
        qb,
        signal({ communityIds: ['riverton'] }),
        'merge',
      );
      expect(clauses).toEqual([
        {
          sql: 'event.communityId = :communityId',
          params: { communityId: 'riverton' },
        },
      ]);
    });

    it('keeps a plain state signal out of district-only events when merging', () => {
      const { qb, clauses } = recordingQuery();
      EventKeyBuilder.applyMatchFilter(qb, signal({}), 'merge');
      expect(clauses.map((clause) => clause.sql)).toEqual([
        'event.stateId = :stateId',
        'NOT (event.communityId IS NULL AND event.districtId IS NOT NULL)',
      ]);
    });

    it('lets a plain state END reach every event of the state', () => {
      const { qb, clauses } = recordingQuery();
      EventKeyBuilder.applyMatchFilter(qb, signal({}), 'end');
      expect(clauses.map((clause) => clause.sql)).toEqual([
        'event.stateId = :stateId',
      ]);
    });

    it('limits a district signal to its district', () => {
      const { qb, clauses } = recordingQuery();
      EventKeyBuilder.applyMatchFilter(
        qb,
        signal({ districtIds: ['north-d1'] }),
        'merge',
      );
      expect(clauses[1]).toEqual({
        sql: 'event.districtId = :districtId',
        params: { districtId: 'north-d1' },
      });
    });

    it('matches a country signal on country-scoped events only', () => {
      const { qb, clauses } = recordingQuery();
      EventKeyBuilder.applyMatchFilter(qb, signal({ stateIds: [] }), 'merge');
      expect(clauses).toEqual([
        {
          sql: 'event.countryId = :countryId',
          params: { countryId: 'arcadia' },
        },
        {
          sql: 'event.scopeType = :scopeType',
          params: { scopeType: ThreatScope.COUNTRY },
        },
      ]);
    });
  });
});
