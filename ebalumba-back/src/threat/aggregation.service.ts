import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { ThreatEvent } from './entities/threat-event.entity';
import { Signal } from './entities/signal.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import {
  ClaimContextRelation,
  SignalKind,
  ThreatAction,
  ThreatEndReason,
  ThreatStatus,
  ThreatType,
} from '../common/enums';

import { signalScope } from './signal-scope';
import { readPositiveIntegerTtl, ThreatTypeTtlConfigError } from './threat-ttl';
import { acquireAggregationLocks } from './aggregation-lock';
import { lockSignalForUpdate } from './lock-signal-for-update';
import { isConfirmingThreatEvidence } from './confirming-threat-evidence';
import { evidenceObservedAt, isEvidenceTtlExpired } from './evidence-time';
import { EventKeyBuilder } from './event-key.builder';
import { EvidenceMerger } from './evidence-merger';
import {
  CLOSEABLE_STATUSES,
  threatEventStateMachine,
} from './event-state-machine';
import { endThreatEvent } from './threat-event-closer';
import {
  appendToLockedEvent,
  findOpenEvents,
  lockEventForUpdate,
} from './threat-event-queries';
import {
  AggregationResult,
  ReplyContextAggregation,
} from './reply-context-aggregation';

export type { AggregationResult } from './reply-context-aggregation';

/** A confirming THREAT Signal of a known threat type. */
type AggregatableSignal = Signal & { threatType: ThreatType };

/**
 * Turns THREAT Signals into canonical ThreatEvents. Identity (scope, lock
 * key, match filter) comes from `EventKeyBuilder`, evidence bookkeeping from
 * `EvidenceMerger`, and every status change is checked by the
 * `EventStateMachine`. Reply Signals (REROUTE, CONTINUATION) are handled by
 * `ReplyContextAggregation`.
 */
@Injectable()
export class AggregationService {
  private readonly logger = new Logger(AggregationService.name);
  private readonly replyContext: ReplyContextAggregation;

  constructor(
    @InjectRepository(ThreatEvent)
    private readonly events: Repository<ThreatEvent>,
    @InjectRepository(ThreatTypeConfig)
    private readonly typeConfigs: Repository<ThreatTypeConfig>,
    private readonly evidence: EvidenceMerger,
  ) {
    this.replyContext = new ReplyContextAggregation(
      evidence,
      (manager, signal, evidenceAt) =>
        this.findOpenEvent(manager, signal, evidenceAt),
    );
  }

  async aggregate(signal: Signal): Promise<AggregationResult[]> {
    if (signal.kind === SignalKind.INFO || !signal.threatType) {
      return [];
    }
    if (
      signal.threatType === ThreatType.UNKNOWN &&
      signal.action !== ThreatAction.END
    ) {
      return [];
    }
    const scope = signalScope(signal);
    if (!scope.communityId && !scope.stateId && !scope.countryId) {
      return [];
    }
    if (signal.action === ThreatAction.END) {
      return this.closeMatchingEvents(signal);
    }
    return this.events.manager.transaction((manager) =>
      this.aggregateConfirmingSignal(manager, signal.id),
    );
  }

  /**
   * START/UPDATE lock order: Signal -> aggregation advisory lock -> ThreatEvent.
   * Open-event lookup happens only after the advisory lock, so two Signals of
   * the same type and region cannot both create an ACTIVE event.
   * A START/UPDATE Signal that already has any Evidence row returns [] so it
   * cannot move to another ThreatEvent. Pair uniqueness is
   * (threat_event_id, signal_id): an UNKNOWN END may attach to several events.
   */
  private async aggregateConfirmingSignal(
    manager: EntityManager,
    signalId: string,
  ): Promise<AggregationResult[]> {
    const persisted = await this.lockAggregatableSignal(manager, signalId);
    if (!persisted) {
      return [];
    }

    const evidenceAt = evidenceObservedAt(persisted);
    const ttlMinutes = await this.resolveEventTtlMinutes(persisted.threatType);
    if (isEvidenceTtlExpired(evidenceAt, ttlMinutes)) {
      this.logger.log(
        JSON.stringify({
          event: 'aggregation_skipped_expired_published_at',
          signalId: persisted.id,
          rawMessageId: persisted.rawMessageId ?? null,
          publishedAt: evidenceAt.toISOString(),
          ttlMinutes,
        }),
      );
      return [];
    }

    if (persisted.contextRelation === ClaimContextRelation.REROUTE) {
      return this.replyContext.reroute(manager, persisted, evidenceAt);
    }
    if (persisted.contextRelation === ClaimContextRelation.CONTINUATION) {
      return this.replyContext.continueParent(manager, persisted, evidenceAt);
    }
    return this.aggregateByIdentity(manager, persisted, evidenceAt, ttlMinutes);
  }

  /**
   * Locks the Signal row. Null unless it is confirming evidence of a known
   * threat type that is not yet evidence of any event.
   */
  private async lockAggregatableSignal(
    manager: EntityManager,
    signalId: string,
  ): Promise<AggregatableSignal | null> {
    const persisted = await lockSignalForUpdate(manager, signalId);
    if (!persisted || !isConfirmingThreatEvidence(persisted)) {
      return null;
    }
    const { threatType } = persisted;
    if (!threatType || threatType === ThreatType.UNKNOWN) {
      return null;
    }
    if (await this.evidence.currentEvidenceOf(manager, persisted.id)) {
      return null;
    }
    return Object.assign(persisted, { threatType });
  }

  /**
   * Under the aggregation lock of the Signal's identity, joins the open event
   * of that identity or creates a new event. An ADDITIONAL_THREAT always
   * creates one.
   */
  private async aggregateByIdentity(
    manager: EntityManager,
    persisted: Signal,
    evidenceAt: Date,
    ttlMinutes: number,
  ): Promise<AggregationResult[]> {
    const locks = EventKeyBuilder.locksOfSignal(persisted);
    if (locks.length === 0) {
      return [];
    }
    await acquireAggregationLocks(manager, locks);
    if (await this.evidence.currentEvidenceOf(manager, persisted.id)) {
      return [];
    }

    if (persisted.contextRelation !== ClaimContextRelation.ADDITIONAL_THREAT) {
      const locked = await this.lockJoinableEvent(
        manager,
        persisted,
        evidenceAt,
      );
      if (locked) {
        const event = await appendToLockedEvent(this.evidence, manager, {
          event: locked,
          signal: persisted,
          evidenceAt,
        });
        return event ? [{ event, created: false }] : [];
      }
    }

    const created = await this.createEvent(
      manager,
      persisted,
      evidenceAt,
      ttlMinutes,
    );
    return created ? [created] : [];
  }

  /**
   * The locked open event of the Signal's identity, if it may become ACTIVE
   * and its TTL has not run out at `evidenceAt`.
   */
  private async lockJoinableEvent(
    manager: EntityManager,
    signal: Signal,
    evidenceAt: Date,
  ): Promise<ThreatEvent | null> {
    const existing = await this.findOpenEvent(manager, signal, evidenceAt);
    if (!existing) {
      return null;
    }
    const locked = await lockEventForUpdate(manager, existing.id);
    if (
      !locked ||
      !threatEventStateMachine.allows(locked.status, ThreatStatus.ACTIVE)
    ) {
      return null;
    }
    return locked;
  }

  /**
   * Closes every ACTIVE or STALE event of the END's identity that started no
   * later than the END message was published.
   */
  private async closeMatchingEvents(
    signal: Signal,
  ): Promise<AggregationResult[]> {
    const endPublishedAt = await this.publishedAtOf(signal);
    const open = await findOpenEvents(
      this.events,
      signal,
      'end',
      endPublishedAt,
    );
    const results: AggregationResult[] = [];
    for (const event of open) {
      const closed = await this.events.manager.transaction((manager) =>
        this.closeEvent(manager, event, signal),
      );
      if (closed) {
        results.push({ event: closed, created: false });
      }
    }
    return results;
  }

  /** Publication time of the Signal's source message (now when unknown). */
  private async publishedAtOf(signal: Signal): Promise<Date> {
    if (signal.rawMessage) {
      return evidenceObservedAt(signal);
    }
    const loaded = await this.events.manager.getRepository(Signal).findOne({
      where: { id: signal.id },
      relations: { rawMessage: true },
    });
    return evidenceObservedAt(loaded ?? signal);
  }

  private async findOpenEvent(
    manager: EntityManager,
    signal: Signal,
    evidenceAt: Date,
  ): Promise<ThreatEvent | null> {
    const [first] = await findOpenEvents(
      manager.getRepository(ThreatEvent),
      signal,
      'merge',
      evidenceAt,
    );
    return first ?? null;
  }

  private async createEvent(
    manager: EntityManager,
    signal: Signal,
    evidenceAt: Date,
    ttlMinutes: number,
  ): Promise<AggregationResult | null> {
    const scope = EventKeyBuilder.scopeOf(signal);
    if (!scope || !signal.threatType) {
      return null;
    }
    const events = manager.getRepository(ThreatEvent);
    const saved = await events.save(
      events.create({
        threatType: signal.threatType,
        status: ThreatStatus.ACTIVE,
        ...scope,
        confidence: signal.totalConfidence,
        startedAt: evidenceAt,
        lastEvidenceAt: evidenceAt,
        version: 1,
        ttlMinutes,
        movementDirection: signal.movementDirection ?? null,
      }),
    );
    if (!(await this.evidence.attach(manager, saved, signal))) {
      await events.delete({ id: saved.id });
      return null;
    }
    return { event: saved, created: true };
  }

  private async resolveEventTtlMinutes(
    threatType: ThreatType,
  ): Promise<number> {
    const config = await this.typeConfigs.findOne({
      where: { id: threatType },
    });
    const ttlMinutes = readPositiveIntegerTtl(config?.defaultTtlMinutes);
    if (ttlMinutes === null) {
      this.logger.error(
        JSON.stringify({
          event: 'threat_event_ttl_config_invalid',
          threatType,
          defaultTtlMinutes: config?.defaultTtlMinutes ?? null,
        }),
      );
      throw new ThreatTypeTtlConfigError(
        `Cannot create ThreatEvent: ThreatTypeConfig for ${threatType} is missing or has invalid defaultTtlMinutes`,
        threatType,
      );
    }
    return ttlMinutes;
  }

  private async closeEvent(
    manager: EntityManager,
    event: ThreatEvent,
    signal: Signal,
  ): Promise<ThreatEvent | null> {
    const locked = await lockEventForUpdate(manager, event.id);
    if (
      !locked ||
      !threatEventStateMachine.allows(locked.status, ThreatStatus.ENDED)
    ) {
      return null;
    }
    await this.evidence.attach(manager, locked, signal);
    const closed = await endThreatEvent(
      manager,
      locked,
      ThreatEndReason.EXPLICIT_SIGNAL,
      CLOSEABLE_STATUSES,
    );
    if (!closed) {
      throw new Error(
        `Failed to close ThreatEvent ${locked.id}: row is not closeable`,
      );
    }
    return closed;
  }
}
