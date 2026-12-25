import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { ThreatStatus, ThreatType } from '../common/enums';
import { Region } from '../geo/entities/region.entity';
import { runExternalOp } from '../common/logging/error-serialize';
import { applySelectedRegionEventFilter } from './threat-coverage';
import type { ThreatEventDto } from './dto/threat-event.dto';

/** Rows returned by the history routes: the most recent events of the region. */
export const HISTORY_LIMIT = 50;

/**
 * Upper bound of the current routes (newest evidence first). Far above the
 * events one region or the country has active at once; it bounds the
 * response when no region is selected.
 */
export const CURRENT_LIMIT = 500;

/** The catalogue rows the public DTOs of a request need, by threat type. */
export type ThreatTypeCatalogue = ReadonlyMap<ThreatType, ThreatTypeConfig>;

@Injectable()
export class ThreatService {
  constructor(
    @InjectRepository(ThreatEvent)
    private readonly events: Repository<ThreatEvent>,
    @InjectRepository(ThreatTypeConfig)
    private readonly typeConfigs: Repository<ThreatTypeConfig>,
  ) {}

  findCurrent(regionIds: string[]): Promise<ThreatEvent[]> {
    return runExternalOp('Postgres ThreatService.findCurrent', () => {
      if (regionIds.length === 0) {
        return this.events.find({
          where: { status: ThreatStatus.ACTIVE },
          order: { lastEvidenceAt: 'DESC' },
          take: CURRENT_LIMIT,
        });
      }

      const qb = this.events
        .createQueryBuilder('event')
        .where('event.status = :status', { status: ThreatStatus.ACTIVE });
      applySelectedRegionEventFilter(qb, regionIds);
      return qb
        .orderBy('event.lastEvidenceAt', 'DESC')
        .take(CURRENT_LIMIT)
        .getMany();
    });
  }

  /**
   * Events that were active at `at` (started at or before it and not ended
   * by then) in the selected regions, newest evidence first; every region
   * when `regionIds` is empty. Used by the ambiguity agent, which judges a
   * message at its publication time.
   */
  findActiveAt(regionIds: string[], at: Date): Promise<ThreatEvent[]> {
    return runExternalOp('Postgres ThreatService.findActiveAt', () => {
      const qb = this.events
        .createQueryBuilder('event')
        .where('event.startedAt <= :at', { at })
        .andWhere('(event.endedAt IS NULL OR event.endedAt > :at)', { at });
      applySelectedRegionEventFilter(qb, regionIds);
      return qb
        .orderBy('event.lastEvidenceAt', 'DESC')
        .take(CURRENT_LIMIT)
        .getMany();
    });
  }

  findHistory(regionIds: string[]): Promise<ThreatEvent[]> {
    return runExternalOp('Postgres ThreatService.findHistory', () => {
      const qb = this.events
        .createQueryBuilder('event')
        .orderBy('event.lastEvidenceAt', 'DESC')
        .take(HISTORY_LIMIT);
      applySelectedRegionEventFilter(qb, regionIds);
      return qb.getMany();
    });
  }

  listTypeConfigs(): Promise<ThreatTypeConfig[]> {
    return this.typeConfigs.find({ order: { severity: 'DESC' } });
  }

  /** Loads the catalogue rows of the events' types once (one query). */
  catalogueFor(events: ThreatEvent[]): Promise<ThreatTypeCatalogue> {
    const types = [...new Set(events.map((event) => event.threatType))];
    if (types.length === 0) {
      return Promise.resolve(new Map());
    }
    return runExternalOp('Postgres ThreatService.catalogueFor', async () => {
      const rows = await this.typeConfigs.find({ where: { id: In(types) } });
      return new Map(rows.map((row) => [row.id, row]));
    });
  }

  async toPublicAll(
    events: ThreatEvent[],
    regions: Region[],
  ): Promise<ThreatEventDto[]> {
    const catalogue = await this.catalogueFor(events);
    return events.map((event) => this.toPublic(event, regions, catalogue));
  }

  toPublic(
    event: ThreatEvent,
    regions: Region[],
    catalogue: ThreatTypeCatalogue,
  ): ThreatEventDto {
    const type = catalogue.get(event.threatType) ?? null;
    const placement = resolvePlacement(event, regions);
    return {
      id: event.id,
      version: event.version,
      threatType: event.threatType,
      status: event.status,
      scopeType: event.scopeType,
      confidence: event.confidence,
      startedAt: event.startedAt,
      lastEvidenceAt: event.lastEvidenceAt,
      endedAt: event.endedAt,
      region: publicRegion(event, placement),
      markerPoint: markerPoint(event, placement),
      display: publicDisplay(event, type),
      movementDirection: event.movementDirection ?? null,
    };
  }
}

interface EventPlacement {
  country: Region | undefined;
  state: Region | undefined;
  community: Region | undefined;
  district: Region | undefined;
}

function resolvePlacement(
  event: ThreatEvent,
  regions: Region[],
): EventPlacement {
  const byId = (id: string | null | undefined) =>
    regions.find((region) => region.id === id);
  return {
    country: byId(event.countryId),
    state: byId(event.stateId),
    community: byId(event.communityId),
    district: event.districtId ? byId(event.districtId) : undefined,
  };
}

function publicRegion(event: ThreatEvent, placement: EventPlacement) {
  const { country, state, community, district } = placement;
  return {
    countryId: event.countryId,
    countryName: country?.name ?? null,
    stateId: event.stateId,
    stateName: state?.name ?? null,
    communityId: event.communityId,
    communityName: community?.name ?? null,
    // The community's centre; clients show "centre (community)".
    communityCenterName: community?.centerName ?? null,
    districtId: event.districtId ?? null,
    districtName: district?.name ?? null,
  };
}

/**
 * Map marker of an event without a community: its district's geometric
 * center, or the center of a city-state (Arcadia City), which is shown like
 * a community of its coverage parent. Community events keep the community
 * center on the client.
 */
function markerPoint(event: ThreatEvent, placement: EventPlacement) {
  if (event.communityId) {
    return null;
  }
  const { district, state } = placement;
  return (
    district?.center ??
    (state?.threatCoverageParentId ? state.center : null) ??
    null
  );
}

function publicDisplay(event: ThreatEvent, type: ThreatTypeConfig | null) {
  return {
    title: type?.displayName ?? event.threatType,
    icon: type?.icon ?? 'unknown',
    color: type?.mapColor ?? '#666666',
    speechLabel: type?.speechLabel ?? event.threatType,
    sound: type?.defaultSound ?? 'hazard_alert',
  };
}
