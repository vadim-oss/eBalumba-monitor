import { EntityManager } from 'typeorm';
import { ThreatScope, ThreatType } from '../common/enums';
import { Signal } from './entities/signal.entity';
import { signalScope } from './signal-scope';

/** One advisory lock of an aggregation; `shared` locks do not exclude each other. */
export interface AggregationLock {
  key: string;
  shared: boolean;
}

const THREAT_LOCK_PREFIX = 'threat-event-aggregation';

/**
 * The advisory locks a writer of a ThreatEvent identity takes, sorted by key.
 *
 * A community event is matched on its community alone, so its writers lock
 * the community key exclusively. A state or district signal may also join a
 * community (or district) event of its state, so state-level writers lock the
 * state key exclusively and community writers of that state take the same
 * state key in shared mode: community writers of one state still run side by
 * side, while a state-level writer excludes all of them. A country event is
 * matched on the country alone.
 */
export function threatEventAggregationLocks(input: {
  threatType: ThreatType;
  countryId?: string | null;
  communityId: string | null;
  stateId: string | null;
}): AggregationLock[] {
  const stateKey = input.stateId
    ? [
        THREAT_LOCK_PREFIX,
        input.threatType,
        ThreatScope.STATE,
        input.stateId,
      ].join('|')
    : null;
  if (input.communityId) {
    const communityKey = [
      THREAT_LOCK_PREFIX,
      input.threatType,
      ThreatScope.COMMUNITY,
      input.communityId,
    ].join('|');
    return mergeAggregationLocks([
      [{ key: communityKey, shared: false }],
      stateKey ? [{ key: stateKey, shared: true }] : [],
    ]);
  }
  if (stateKey) {
    return [{ key: stateKey, shared: false }];
  }
  if (input.countryId) {
    return [
      {
        key: [
          THREAT_LOCK_PREFIX,
          input.threatType,
          ThreatScope.COUNTRY,
          input.countryId,
        ].join('|'),
        shared: false,
      },
    ];
  }
  return [];
}

export function threatEventAggregationLocksOfSignal(
  signal: Signal,
): AggregationLock[] {
  if (!signal.threatType) {
    return [];
  }
  const scope = signalScope(signal);
  return threatEventAggregationLocks({
    threatType: signal.threatType,
    countryId: scope.countryId,
    communityId: scope.communityId,
    stateId: scope.stateId,
  });
}

/**
 * Union of lock sets, sorted by key; a key wanted exclusively by any set is
 * taken exclusively. Every writer takes its locks in this one key order, so
 * writers that need several identities at once cannot deadlock.
 */
export function mergeAggregationLocks(
  sets: AggregationLock[][],
): AggregationLock[] {
  const merged = new Map<string, boolean>();
  for (const lock of sets.flat()) {
    merged.set(lock.key, (merged.get(lock.key) ?? true) && lock.shared);
  }
  return [...merged.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, shared]) => ({ key, shared }));
}

/**
 * Transaction-scoped Postgres advisory lock on `key`, shared by threat and
 * info event aggregation (each builds its own key). The 64-bit hash stays in
 * SQL (`hashtextextended`) so it is never coerced through a JS number.
 */
export async function acquireAggregationLock(
  manager: EntityManager,
  key: string,
  options: { shared?: boolean } = {},
): Promise<void> {
  const fn = options.shared
    ? 'pg_advisory_xact_lock_shared'
    : 'pg_advisory_xact_lock';
  await manager.query(`SELECT ${fn}(hashtextextended($1::text, 0))`, [key]);
}

/** Takes the locks in the given (sorted) order. */
export async function acquireAggregationLocks(
  manager: EntityManager,
  locks: AggregationLock[],
): Promise<void> {
  for (const lock of locks) {
    await acquireAggregationLock(manager, lock.key, { shared: lock.shared });
  }
}
