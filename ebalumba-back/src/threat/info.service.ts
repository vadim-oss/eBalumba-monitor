import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { InfoEvent } from './entities/info-event.entity';
import { InfoEventItem } from './entities/info-event-item.entity';
import { Signal } from './entities/signal.entity';
import { InfoEventStatus, ThreatScope } from '../common/enums';
import { Region } from '../geo/entities/region.entity';
import { runExternalOp } from '../common/logging/error-serialize';
import type { InfoEventDto } from './dto/info-event.dto';
import { CURRENT_LIMIT, HISTORY_LIMIT } from './threat.service';
import { SELECTED_REGION_COUNTRY_IDS_SQL } from './threat-coverage';

@Injectable()
export class InfoService {
  constructor(
    @InjectRepository(InfoEvent)
    private readonly events: Repository<InfoEvent>,
    @InjectRepository(InfoEventItem)
    private readonly items: Repository<InfoEventItem>,
    @InjectRepository(Signal)
    private readonly signals: Repository<Signal>,
  ) {}

  findCurrent(regionIds: string[]): Promise<InfoEvent[]> {
    return runExternalOp('Postgres InfoService.findCurrent', () => {
      const qb = this.events
        .createQueryBuilder('event')
        .where('event.status = :status', { status: InfoEventStatus.ACTIVE })
        .andWhere('event.expiresAt > :now', { now: new Date() });
      applyInfoRegionFilter(qb, regionIds);
      return qb
        .orderBy('event.lastEvidenceAt', 'DESC')
        .take(CURRENT_LIMIT)
        .getMany();
    });
  }

  findHistory(regionIds: string[]): Promise<InfoEvent[]> {
    return runExternalOp('Postgres InfoService.findHistory', () => {
      const qb = this.events
        .createQueryBuilder('event')
        .orderBy('event.lastEvidenceAt', 'DESC')
        .take(HISTORY_LIMIT);
      applyInfoRegionFilter(qb, regionIds);
      return qb.getMany();
    });
  }

  /** Items and their signals for all events in two queries, then one DTO per event. */
  async toPublicAll(
    events: InfoEvent[],
    regions: Region[],
  ): Promise<InfoEventDto[]> {
    if (events.length === 0) {
      return [];
    }
    const rows = await this.items.find({
      where: { infoEventId: In(events.map((event) => event.id)) },
      order: { createdAt: 'ASC' },
    });
    const signals =
      rows.length === 0
        ? []
        : await this.signals.find({
            where: { id: In(rows.map((row) => row.signalId)) },
          });
    const signalsById = new Map(signals.map((signal) => [signal.id, signal]));
    return events.map((event) =>
      toPublicInfoEvent(
        event,
        regions,
        rows.filter((row) => row.infoEventId === event.id),
        signalsById,
      ),
    );
  }
}

function toPublicInfoEvent(
  event: InfoEvent,
  regions: Region[],
  rows: InfoEventItem[],
  signalsById: ReadonlyMap<string, Signal>,
): InfoEventDto {
  const country = regions.find((region) => region.id === event.countryId);
  const state = regions.find((region) => region.id === event.stateId);
  return {
    id: event.id,
    version: event.version,
    status: event.status,
    horizon: event.horizon,
    scopeType: event.scopeType,
    summary: event.summary,
    lastEvidenceAt: event.lastEvidenceAt,
    expiresAt: event.expiresAt,
    region: {
      countryId: event.countryId,
      countryName: country?.name ?? null,
      stateId: event.stateId,
      stateName: state?.name ?? null,
    },
    items: rows.map((row) => {
      const signal = signalsById.get(row.signalId);
      return {
        signalId: row.signalId,
        threatType: row.threatType,
        forecastFrom: row.forecastFrom,
        forecastTo: row.forecastTo,
        confidence: row.confidence,
        mentionedModels: row.mentionedModels ?? [],
        evidenceText: signal?.evidenceText ?? null,
      };
    }),
  };
}

function applyInfoRegionFilter(
  qb: ReturnType<Repository<InfoEvent>['createQueryBuilder']>,
  regionIds: string[],
): void {
  if (regionIds.length === 0) {
    return;
  }
  qb.andWhere(
    `(
      event.state_id IN (:...regionIds)
      OR event.country_id IN (:...regionIds)
      OR (
        event.scope_type = :countryScope
        AND event.country_id IN (${SELECTED_REGION_COUNTRY_IDS_SQL})
      )
    )`,
    { regionIds, countryScope: ThreatScope.COUNTRY },
  );
}
