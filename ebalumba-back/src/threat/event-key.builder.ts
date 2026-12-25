import { Repository } from 'typeorm';
import { ThreatScope } from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import {
  AggregationLock,
  mergeAggregationLocks,
  threatEventAggregationLocks,
  threatEventAggregationLocksOfSignal,
} from './aggregation-lock';
import { signalDistrictId, signalScope } from './signal-scope';

/** Geographic identity a ThreatEvent is created with and matched on. */
export interface ThreatEventScopeKey {
  scopeType: ThreatScope;
  countryId: string | null;
  stateId: string | null;
  communityId: string | null;
  districtId: string | null;
}

/** `merge`: the event a START/UPDATE joins. `end`: the events an END closes. */
export type EventMatchPurpose = 'merge' | 'end';

type EventQuery = ReturnType<Repository<ThreatEvent>['createQueryBuilder']>;

/**
 * Builds the identity of a ThreatEvent from a Signal: the scope a new event
 * gets, the advisory locks that serialise writers of that identity, and the
 * SQL filter that finds existing events with it. Keeping the three in one
 * place keeps them consistent: two signals that may match the same open
 * event take conflicting locks. A community signal locks its community
 * exclusively and its state in shared mode; a state or district signal,
 * which may join a community or district event of its state, locks the state
 * exclusively (see `threatEventAggregationLocks`).
 */
export class EventKeyBuilder {
  /** Most specific scope of the signal: community, else state (+district), else country. */
  static scopeOf(signal: Signal): ThreatEventScopeKey | null {
    const scope = signalScope(signal);
    const districtId = signalDistrictId(signal);
    if (scope.communityId) {
      return {
        scopeType: ThreatScope.COMMUNITY,
        countryId: scope.countryId,
        stateId: scope.stateId,
        communityId: scope.communityId,
        districtId,
      };
    }
    if (scope.stateId) {
      return {
        scopeType: ThreatScope.STATE,
        countryId: scope.countryId,
        stateId: scope.stateId,
        communityId: null,
        districtId,
      };
    }
    if (scope.countryId) {
      return {
        scopeType: ThreatScope.COUNTRY,
        countryId: scope.countryId,
        stateId: null,
        communityId: null,
        districtId: null,
      };
    }
    return null;
  }

  static locksOfSignal(signal: Signal): AggregationLock[] {
    return threatEventAggregationLocksOfSignal(signal);
  }

  static locksOfEvent(event: ThreatEvent): AggregationLock[] {
    if (!event.threatType) {
      return [];
    }
    return threatEventAggregationLocks({
      threatType: event.threatType,
      countryId: event.countryId,
      communityId: event.communityId,
      stateId: event.stateId,
    });
  }

  /** The union of lock sets in the one key order every writer uses. */
  static mergedLocks(sets: AggregationLock[][]): AggregationLock[] {
    return mergeAggregationLocks(sets);
  }

  /**
   * A district signal only reaches events of its district; a plain state
   * signal does not join a district-only event (it would move to the
   * district marker) but still ends it. A state signal may join a community
   * event of its state; a community signal never joins a state-wide event.
   */
  static applyMatchFilter(
    qb: EventQuery,
    signal: Signal,
    purpose: EventMatchPurpose,
  ): void {
    const scope = signalScope(signal);
    if (scope.communityId) {
      qb.andWhere('event.communityId = :communityId', {
        communityId: scope.communityId,
      });
      return;
    }
    if (scope.stateId) {
      qb.andWhere('event.stateId = :stateId', { stateId: scope.stateId });
      const districtId = signalDistrictId(signal);
      if (districtId) {
        qb.andWhere('event.districtId = :districtId', { districtId });
      } else if (purpose === 'merge') {
        qb.andWhere(
          'NOT (event.communityId IS NULL AND event.districtId IS NOT NULL)',
        );
      }
      return;
    }
    if (scope.countryId) {
      qb.andWhere('event.countryId = :countryId', {
        countryId: scope.countryId,
      });
      qb.andWhere('event.scopeType = :scopeType', {
        scopeType: ThreatScope.COUNTRY,
      });
    }
  }
}
