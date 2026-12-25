import { ThreatStatus } from '../common/enums';

/** Raised when code tries to move a ThreatEvent to a status its lifecycle forbids. */
export class IllegalThreatStatusTransitionError extends Error {
  constructor(
    readonly from: ThreatStatus,
    readonly to: ThreatStatus,
    readonly threatEventId: string | null = null,
  ) {
    super(
      `Illegal ThreatEvent status transition ${from} -> ${to}` +
        (threatEventId ? ` (event ${threatEventId})` : ''),
    );
    this.name = 'IllegalThreatStatusTransitionError';
  }
}

export type ThreatStatusTransitions = Readonly<
  Record<ThreatStatus, readonly ThreatStatus[]>
>;

/**
 * Lifecycle of a ThreatEvent. A pair `from -> from` is an in-place update
 * (new evidence, recomputed confidence) that keeps the status.
 *
 * - ACTIVE: new evidence keeps it ACTIVE; the TTL pass makes it STALE; an
 *   END signal, an official all-clear, a reroute merge or the retraction of
 *   its last evidence ends it.
 * - STALE: expired by TTL. It is never revived (a new signal opens a new
 *   event); an END signal or retraction can still end it, and retraction may
 *   recompute its confidence.
 * - ENDED: terminal; no update of any kind.
 */
export const THREAT_STATUS_TRANSITIONS: ThreatStatusTransitions = {
  [ThreatStatus.ACTIVE]: [
    ThreatStatus.ACTIVE,
    ThreatStatus.STALE,
    ThreatStatus.ENDED,
  ],
  [ThreatStatus.STALE]: [ThreatStatus.STALE, ThreatStatus.ENDED],
  [ThreatStatus.ENDED]: [],
};

/**
 * Explicit state machine for ThreatEvent.status. Every writer of the status
 * (aggregation, TTL expiration, retraction, official all-clear) asks it
 * whether a move is legal, and builds its `WHERE status IN (...)` guard from
 * it, so the SQL and the lifecycle cannot drift apart.
 */
export class EventStateMachine {
  constructor(
    private readonly transitions: ThreatStatusTransitions = THREAT_STATUS_TRANSITIONS,
  ) {}

  allows(from: ThreatStatus, to: ThreatStatus): boolean {
    return this.transitions[from].includes(to);
  }

  isTerminal(status: ThreatStatus): boolean {
    return this.transitions[status].length === 0;
  }

  /** Throws `IllegalThreatStatusTransitionError` unless `from -> to` is allowed. */
  assertTransition(
    from: ThreatStatus,
    to: ThreatStatus,
    threatEventId: string | null = null,
  ): void {
    if (!this.allows(from, to)) {
      throw new IllegalThreatStatusTransitionError(from, to, threatEventId);
    }
  }

  /** Every status whose row may be updated in place (`from -> from`). */
  updatableInPlace(): ThreatStatus[] {
    return (Object.keys(this.transitions) as ThreatStatus[]).filter((status) =>
      this.allows(status, status),
    );
  }

  /** Every status that may legally become `to` (including `to` itself when an in-place update is allowed). */
  sourcesOf(to: ThreatStatus): ThreatStatus[] {
    return (Object.keys(this.transitions) as ThreatStatus[]).filter((from) =>
      this.allows(from, to),
    );
  }

  /**
   * Guard for set-based SQL writers that pick their own subset of source
   * statuses: returns `from` unchanged after checking that each of them may
   * become `to`.
   */
  guardSources(
    from: readonly ThreatStatus[],
    to: ThreatStatus,
  ): ThreatStatus[] {
    for (const status of from) {
      this.assertTransition(status, to);
    }
    return [...from];
  }
}

export const threatEventStateMachine = new EventStateMachine();

/** Statuses an END, a retraction or an all-clear may close: every status that may become ENDED. */
export const CLOSEABLE_STATUSES = threatEventStateMachine.sourcesOf(
  ThreatStatus.ENDED,
);
