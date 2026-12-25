import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import {
  InfoEventStatus,
  InfoHorizon,
  SignalKind,
  SignalRetractionReason,
  ThreatScope,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import { InfoEvent } from './entities/info-event.entity';
import { InfoEventItem } from './entities/info-event-item.entity';
import { acquireAggregationLock } from './aggregation-lock';
import { lockSignalForUpdate } from './lock-signal-for-update';
import { signalScope } from './signal-scope';
import {
  evidenceObservedAt,
  isEvidenceTtlExpired,
  laterOf,
} from './evidence-time';
import { infoExpiresAt, infoHorizonTtlMinutes } from './info-horizon';

export interface InfoAggregationResult {
  event: InfoEvent;
  created: boolean;
}

@Injectable()
export class InfoAggregationService {
  private readonly logger = new Logger(InfoAggregationService.name);

  constructor(
    @InjectRepository(InfoEvent)
    private readonly events: Repository<InfoEvent>,
  ) {}

  async aggregate(signal: Signal): Promise<InfoAggregationResult[]> {
    if (signal.kind !== SignalKind.INFO || !signal.infoHorizon) {
      return [];
    }
    return this.events.manager.transaction((manager) =>
      this.aggregateInTransaction(manager, signal.id),
    );
  }

  async retractFromRawMessage(
    rawMessageId: string,
    reason: SignalRetractionReason,
  ): Promise<InfoEvent[]> {
    return this.events.manager.transaction((manager) =>
      this.retractInTransaction(manager, rawMessageId, reason),
    );
  }

  private async aggregateInTransaction(
    manager: EntityManager,
    signalId: string,
  ): Promise<InfoAggregationResult[]> {
    const persisted = await lockSignalForUpdate(manager, signalId);
    if (
      !persisted ||
      persisted.kind !== SignalKind.INFO ||
      persisted.retractedAt ||
      !persisted.infoHorizon
    ) {
      return [];
    }

    const existingItem = await manager.getRepository(InfoEventItem).findOne({
      where: { signalId: persisted.id },
    });
    if (existingItem) {
      return [];
    }

    const identity = infoEventIdentity(persisted);
    if (!identity) {
      return [];
    }
    const evidenceAt = evidenceObservedAt(persisted);
    const ttlMinutes = infoHorizonTtlMinutes(identity.horizon);
    if (isEvidenceTtlExpired(evidenceAt, ttlMinutes)) {
      this.logger.log(
        JSON.stringify({
          event: 'info_aggregation_skipped_expired_published_at',
          signalId: persisted.id,
          publishedAt: evidenceAt.toISOString(),
          horizon: identity.horizon,
          ttlMinutes,
        }),
      );
      return [];
    }

    await acquireAggregationLock(
      manager,
      infoEventAggregationLockKey(identity),
    );

    const open = await this.findOpenEvent(manager, identity);
    if (open) {
      const result = await this.appendToEvent(manager, open, {
        signal: persisted,
        identity,
        evidenceAt,
      });
      return result ? [result] : [];
    }

    const created = await this.createEvent(
      manager,
      persisted,
      identity,
      evidenceAt,
    );
    return created ? [{ event: created, created: true }] : [];
  }

  private async findOpenEvent(
    manager: EntityManager,
    identity: InfoEventIdentity,
  ): Promise<InfoEvent | null> {
    const qb = manager
      .getRepository(InfoEvent)
      .createQueryBuilder('event')
      .where('event.status = :status', { status: InfoEventStatus.ACTIVE })
      .andWhere('event.horizon = :horizon', { horizon: identity.horizon })
      .andWhere('event.expiresAt > :now', { now: new Date() })
      .andWhere('event.scopeType = :scopeType', {
        scopeType: identity.scopeType,
      });
    if (identity.scopeType === ThreatScope.COUNTRY) {
      qb.andWhere('event.countryId = :countryId', {
        countryId: identity.countryId,
      });
    } else {
      qb.andWhere('event.stateId = :stateId', { stateId: identity.stateId });
    }
    return qb.orderBy('event.lastEvidenceAt', 'DESC').getOne();
  }

  private async createEvent(
    manager: EntityManager,
    signal: Signal,
    identity: InfoEventIdentity,
    evidenceAt: Date,
  ): Promise<InfoEvent | null> {
    const events = manager.getRepository(InfoEvent);
    const event = events.create({
      status: InfoEventStatus.ACTIVE,
      scopeType: identity.scopeType,
      countryId: identity.countryId,
      stateId: identity.stateId,
      horizon: identity.horizon,
      summary: null,
      lastEvidenceAt: evidenceAt,
      expiresAt: infoExpiresAt(evidenceAt, identity.horizon),
      version: 1,
    });
    const saved = await events.save(event);
    const attached = await this.attachItem(manager, saved, signal);
    if (!attached) {
      await events.delete({ id: saved.id });
      return null;
    }
    return saved;
  }

  /**
   * Appends under the row lock; opens a new event (`created: true`) when the
   * row expired meanwhile. Null when nothing changed: the signal was already
   * an item of the event, so there is no new version to publish.
   */
  private async appendToEvent(
    manager: EntityManager,
    event: InfoEvent,
    item: { signal: Signal; identity: InfoEventIdentity; evidenceAt: Date },
  ): Promise<{ event: InfoEvent; created: boolean } | null> {
    const { signal, identity, evidenceAt } = item;
    const locked = await manager
      .createQueryBuilder(InfoEvent, 'event')
      .setLock('pessimistic_write')
      .where('event.id = :id', { id: event.id })
      .getOne();
    if (!locked || locked.status !== InfoEventStatus.ACTIVE) {
      const created = await this.createEvent(
        manager,
        signal,
        identity,
        evidenceAt,
      );
      return created ? { event: created, created: true } : null;
    }
    const attached = await this.attachItem(manager, locked, signal);
    if (!attached) {
      return null;
    }
    locked.lastEvidenceAt = laterOf(locked.lastEvidenceAt, evidenceAt);
    locked.expiresAt = laterOf(
      locked.expiresAt,
      infoExpiresAt(evidenceAt, locked.horizon),
    );
    locked.version += 1;
    return {
      event: await manager.getRepository(InfoEvent).save(locked),
      created: false,
    };
  }

  private async attachItem(
    manager: EntityManager,
    event: InfoEvent,
    signal: Signal,
  ): Promise<boolean> {
    const result = await manager
      .createQueryBuilder()
      .insert()
      .into(InfoEventItem)
      .values({
        infoEventId: event.id,
        signalId: signal.id,
        threatType: signal.threatType,
        forecastFrom: signal.forecastFrom,
        forecastTo: signal.forecastTo,
        confidence: signal.totalConfidence,
        mentionedModels: signal.mentionedModels ?? [],
      })
      .orIgnore()
      .returning('id')
      .execute();
    return Array.isArray(result.raw) && result.raw.length > 0;
  }

  private async retractInTransaction(
    manager: EntityManager,
    rawMessageId: string,
    reason: SignalRetractionReason,
  ): Promise<InfoEvent[]> {
    const lockedSignals = await manager
      .createQueryBuilder(Signal, 'signal')
      .setLock('pessimistic_write')
      .where('signal.rawMessageId = :rawMessageId', { rawMessageId })
      .andWhere('signal.kind = :kind', { kind: SignalKind.INFO })
      .andWhere('signal.retractedAt IS NULL')
      .orderBy('signal.id', 'ASC')
      .getMany();
    if (lockedSignals.length === 0) {
      return [];
    }

    const items = await manager.getRepository(InfoEventItem).find({
      where: { signalId: In(lockedSignals.map((signal) => signal.id)) },
    });
    const eventIds = [...new Set(items.map((item) => item.infoEventId))].sort(
      (left, right) => left.localeCompare(right),
    );

    const retractedAt = new Date();
    for (const signal of lockedSignals) {
      signal.retractedAt = retractedAt;
      signal.retractionReason = reason;
      await manager.getRepository(Signal).save(signal);
    }

    if (eventIds.length === 0) {
      return [];
    }

    const lockedEvents = await manager
      .createQueryBuilder(InfoEvent, 'event')
      .setLock('pessimistic_write')
      .where('event.id IN (:...eventIds)', { eventIds })
      .orderBy('event.id', 'ASC')
      .getMany();

    await manager.getRepository(InfoEventItem).delete({
      signalId: In(lockedSignals.map((signal) => signal.id)),
    });

    const changed: InfoEvent[] = [];
    for (const event of lockedEvents) {
      const updated = await this.reconcileEvent(manager, event);
      if (updated) {
        changed.push(updated);
      }
    }
    return changed;
  }

  private async reconcileEvent(
    manager: EntityManager,
    event: InfoEvent,
  ): Promise<InfoEvent | null> {
    if (event.status === InfoEventStatus.EXPIRED) {
      return null;
    }
    const remaining = await manager.getRepository(InfoEventItem).find({
      where: { infoEventId: event.id },
    });
    if (remaining.length === 0) {
      event.status = InfoEventStatus.EXPIRED;
      event.version += 1;
      event.expiresAt = new Date();
      return manager.getRepository(InfoEvent).save(event);
    }
    const related = await manager.getRepository(Signal).find({
      where: { id: In(remaining.map((item) => item.signalId)) },
      relations: { rawMessage: true },
    });
    const now = new Date();
    let lastEvidenceAt: Date | null = null;
    let expiresAt: Date | null = null;
    for (const signal of related) {
      if (!signal.infoHorizon) {
        continue;
      }
      const evidenceAt = evidenceObservedAt(signal, now);
      lastEvidenceAt = lastEvidenceAt
        ? laterOf(lastEvidenceAt, evidenceAt)
        : evidenceAt;
      const nextExpires = infoExpiresAt(evidenceAt, signal.infoHorizon);
      expiresAt = expiresAt ? laterOf(expiresAt, nextExpires) : nextExpires;
    }
    event.lastEvidenceAt = lastEvidenceAt ?? event.lastEvidenceAt;
    event.expiresAt = expiresAt ?? event.expiresAt;
    event.version += 1;
    if (
      isEvidenceTtlExpired(
        event.lastEvidenceAt,
        infoHorizonTtlMinutes(event.horizon),
      )
    ) {
      event.status = InfoEventStatus.EXPIRED;
    }
    return manager.getRepository(InfoEvent).save(event);
  }
}

export interface InfoEventIdentity {
  horizon: InfoHorizon;
  scopeType: ThreatScope.COUNTRY | ThreatScope.STATE;
  countryId: string | null;
  stateId: string | null;
}

export function infoEventIdentity(signal: Signal): InfoEventIdentity | null {
  if (!signal.infoHorizon) {
    return null;
  }
  const scope = signalScope(signal);
  if (scope.countryId && !scope.stateId && !scope.communityId) {
    return {
      horizon: signal.infoHorizon,
      scopeType: ThreatScope.COUNTRY,
      countryId: scope.countryId,
      stateId: null,
    };
  }
  const stateId = scope.stateId;
  if (!stateId) {
    return null;
  }
  return {
    horizon: signal.infoHorizon,
    scopeType: ThreatScope.STATE,
    countryId: scope.countryId,
    stateId,
  };
}

export function infoEventAggregationLockKey(
  identity: InfoEventIdentity,
): string {
  const target =
    identity.scopeType === ThreatScope.COUNTRY
      ? identity.countryId
      : identity.stateId;
  return [
    'info-event-aggregation',
    identity.scopeType,
    target,
    identity.horizon,
  ].join('|');
}
