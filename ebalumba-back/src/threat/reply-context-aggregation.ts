import { EntityManager } from 'typeorm';
import { ThreatEndReason, ThreatStatus } from '../common/enums';
import { acquireAggregationLocks } from './aggregation-lock';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { EventKeyBuilder } from './event-key.builder';
import { EvidenceMerger } from './evidence-merger';
import { endThreatEvent } from './threat-event-closer';
import {
  appendToLockedEvent,
  lockEventForUpdate,
} from './threat-event-queries';

export interface AggregationResult {
  event: ThreatEvent;
  created: boolean;
}

/** The joinable event of the Signal's identity whose TTL is live at `evidenceAt`. */
export type OpenEventFinder = (
  manager: EntityManager,
  signal: Signal,
  evidenceAt: Date,
) => Promise<ThreatEvent | null>;

/**
 * Aggregates reply Signals that refer to the event of the replied-to
 * message: a CONTINUATION joins that event, a REROUTE moves it to the
 * Signal's place or merges it into an open event already there.
 */
export class ReplyContextAggregation {
  constructor(
    private readonly evidence: EvidenceMerger,
    private readonly findOpenEvent: OpenEventFinder,
  ) {}

  async reroute(
    manager: EntityManager,
    signal: Signal,
    evidenceAt: Date,
  ): Promise<AggregationResult[]> {
    const source = await this.singleActiveParentEvent(manager, signal);
    if (!source) {
      return [];
    }
    await acquireAggregationLocks(
      manager,
      EventKeyBuilder.mergedLocks([
        EventKeyBuilder.locksOfEvent(source),
        EventKeyBuilder.locksOfSignal(signal),
      ]),
    );
    const lockedSource = await this.lockActiveParent(manager, source, signal);
    if (!lockedSource) {
      return [];
    }
    const target = await this.findOpenEvent(manager, signal, evidenceAt);
    if (target && target.id !== lockedSource.id) {
      const lockedTarget = await lockEventForUpdate(manager, target.id);
      if (!lockedTarget || lockedTarget.status !== ThreatStatus.ACTIVE) {
        return [];
      }
      return this.mergeRerouteIntoTarget(manager, {
        source: lockedSource,
        target: lockedTarget,
        signal,
        evidenceAt,
      });
    }
    return this.moveEventTarget(manager, lockedSource, signal, evidenceAt);
  }

  async continueParent(
    manager: EntityManager,
    signal: Signal,
    evidenceAt: Date,
  ): Promise<AggregationResult[]> {
    const parent = await this.singleActiveParentEvent(manager, signal);
    if (!parent) {
      return [];
    }
    await acquireAggregationLocks(
      manager,
      EventKeyBuilder.locksOfEvent(parent),
    );
    const locked = await this.lockActiveParent(manager, parent, signal);
    if (!locked) {
      return [];
    }
    const event = await appendToLockedEvent(this.evidence, manager, {
      event: locked,
      signal,
      evidenceAt,
    });
    return event ? [{ event, created: false }] : [];
  }

  /** The one ACTIVE event the replied-to message is evidence for, if exactly one. */
  private async singleActiveParentEvent(
    manager: EntityManager,
    signal: Signal,
  ): Promise<ThreatEvent | null> {
    const parentId = signal.contextRawMessageId;
    if (!parentId || !signal.threatType) {
      return null;
    }
    const parents = await this.evidence.eventsOfMessage(
      manager,
      parentId,
      signal.threatType,
    );
    const active = parents.filter(
      (item) => item.status === ThreatStatus.ACTIVE,
    );
    return active.length === 1 ? active[0] : null;
  }

  /** Re-checks, under the advisory lock, that the signal is unaggregated and the parent still ACTIVE and of its type. */
  private async lockActiveParent(
    manager: EntityManager,
    parent: ThreatEvent,
    signal: Signal,
  ): Promise<ThreatEvent | null> {
    if (await this.evidence.currentEvidenceOf(manager, signal.id)) {
      return null;
    }
    const locked = await lockEventForUpdate(manager, parent.id);
    if (!locked || locked.status !== ThreatStatus.ACTIVE) {
      return null;
    }
    return locked.threatType === signal.threatType ? locked : null;
  }

  /**
   * Moves the locked event to the signal's place. The scope is checked before
   * anything is written; a refresh that fails after the evidence was attached
   * throws, so the surrounding transaction rolls the attachment back.
   */
  private async moveEventTarget(
    manager: EntityManager,
    event: ThreatEvent,
    signal: Signal,
    evidenceAt: Date,
  ): Promise<AggregationResult[]> {
    const scope = EventKeyBuilder.scopeOf(signal);
    if (!scope) {
      return [];
    }
    if (!(await this.evidence.attach(manager, event, signal))) {
      return [];
    }
    const moved = await this.evidence.refreshEvent(
      manager,
      event,
      signal,
      evidenceAt,
      { fromStatuses: [ThreatStatus.ACTIVE], scope },
    );
    if (!moved) {
      throw new Error(
        `Failed to move ThreatEvent ${event.id} on reroute: row is not ACTIVE`,
      );
    }
    return [{ event: moved, created: false }];
  }

  /**
   * Merges the rerouted source event into the open target event. The signal
   * is attached first, so a signal that is already evidence writes nothing;
   * a failure after the first write throws, so the surrounding transaction
   * rolls the half-done merge back.
   */
  private async mergeRerouteIntoTarget(
    manager: EntityManager,
    merge: {
      source: ThreatEvent;
      target: ThreatEvent;
      signal: Signal;
      evidenceAt: Date;
    },
  ): Promise<AggregationResult[]> {
    const { source, target, signal, evidenceAt } = merge;
    if (!(await this.evidence.attach(manager, target, signal))) {
      return [];
    }
    await this.evidence.copyEvidence(manager, source, target);
    const merged = await this.evidence.refreshEvent(
      manager,
      target,
      signal,
      evidenceAt,
      { fromStatuses: [ThreatStatus.ACTIVE] },
    );
    const closed = await endThreatEvent(
      manager,
      source,
      ThreatEndReason.MERGED_REROUTE,
      [ThreatStatus.ACTIVE],
    );
    if (!merged || !closed) {
      throw new Error(
        `Failed to merge rerouted ThreatEvent ${source.id} into ${target.id}`,
      );
    }
    return [
      { event: merged, created: false },
      { event: closed, created: false },
    ];
  }
}
