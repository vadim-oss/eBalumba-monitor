import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { Region } from './entities/region.entity';
import { RegionType } from '../common/enums';
import {
  RegionCatalogDto,
  toRegionCatalogResponse,
} from './dto/region-catalog.dto';
import { runExternalOp } from '../common/logging/error-serialize';
import { ResolvedLocationDto } from './dto/resolve-geo.dto';

/**
 * How far outside every region outline a point may lie and still resolve to
 * the nearest region centre (an offshore point, a gap between outlines).
 * Farther points are outside the covered area and are not resolved.
 */
export const NEAREST_REGION_MAX_DISTANCE_M = 25_000;

interface RegionQueryRow {
  id: string;
  name: string;
  type: RegionType;
  parent_id: string | null;
}

@Injectable()
export class GeoService {
  constructor(
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  async resolvePoint(
    latitude: number,
    longitude: number,
  ): Promise<ResolvedLocationDto> {
    const matched = await runExternalOp(
      'Postgres GeoService.resolvePoint',
      () =>
        this.regions.query<RegionQueryRow[]>(
          `
      SELECT id, name, type, parent_id
      FROM regions
      WHERE ST_Contains(geometry, ST_SetSRID(ST_MakePoint($1, $2), 4326))
      `,
          [longitude, latitude],
        ),
    );

    const community = matched.find((row) => row.type === RegionType.COMMUNITY);
    const state = matched.find((row) => row.type === RegionType.STATE);

    if (!community && !state) {
      return this.resolveByNearest(latitude, longitude);
    }

    return {
      stateId: state?.id ?? community?.parent_id ?? null,
      communityId: community?.id ?? null,
    };
  }

  async listCatalog(input: {
    type?: RegionType;
    includeGeometry?: boolean;
    parentId?: string;
  }): Promise<RegionCatalogDto> {
    const includeGeometry = input.includeGeometry === true;
    const qb = this.regions.createQueryBuilder('region');
    if (input.type) {
      qb.andWhere('region.type = :type', { type: input.type });
    }
    if (input.parentId) {
      qb.andWhere('region.parentId = :parentId', { parentId: input.parentId });
    }
    qb.orderBy('region.name', 'ASC');
    this.selectCatalogColumns(qb, includeGeometry);
    const items = await qb.getMany();
    return toRegionCatalogResponse(items, includeGeometry);
  }

  async listChildren(input: {
    stateId: string;
    type?: RegionType;
    includeGeometry?: boolean;
  }): Promise<RegionCatalogDto> {
    const parent = await this.regions.findOne({ where: { id: input.stateId } });
    if (!parent || parent.type !== RegionType.STATE) {
      throw new NotFoundException(`State ${input.stateId} not found`);
    }
    return this.listCatalog({
      type: input.type ?? RegionType.COMMUNITY,
      includeGeometry: input.includeGeometry,
      parentId: input.stateId,
    });
  }

  private selectCatalogColumns(
    qb: SelectQueryBuilder<Region>,
    includeGeometry: boolean,
  ): void {
    if (includeGeometry) {
      return;
    }
    qb.select([
      'region.id',
      'region.name',
      'region.type',
      'region.parentId',
      'region.code',
      'region.officialRegionCode',
      'region.threatCoverageParentId',
      'region.centerName',
      'region.center',
      'region.updatedAt',
    ]);
  }

  findById(id: string): Promise<Region | null> {
    return this.regions.findOne({ where: { id } });
  }

  /** States whose threat coverage parent is one of `parentIds`. */
  findCoveredStates(parentIds: string[]): Promise<Region[]> {
    if (parentIds.length === 0) {
      return Promise.resolve([]);
    }
    return runExternalOp('Postgres GeoService.findCoveredStates', () =>
      this.regions.find({
        select: { id: true, threatCoverageParentId: true },
        where: {
          type: RegionType.STATE,
          threatCoverageParentId: In(parentIds),
        },
      }),
    );
  }

  findManyByIds(ids: string[]): Promise<Region[]> {
    if (ids.length === 0) {
      return Promise.resolve([]);
    }
    return runExternalOp('Postgres GeoService.findManyByIds', () =>
      this.regions
        .createQueryBuilder('region')
        .where('region.id IN (:...ids)', { ids })
        .getMany(),
    );
  }

  /**
   * The community with the nearest centre and its state (the community's
   * parent), for a point within `NEAREST_REGION_MAX_DISTANCE_M` of some
   * region outline; 404 otherwise. Only community centres compete: a state
   * or the country shares its centre with its capital community, so ranking
   * them too would tie. Equal distances fall back to the id for a stable
   * answer.
   */
  private async resolveByNearest(
    latitude: number,
    longitude: number,
  ): Promise<ResolvedLocationDto> {
    const rows = await runExternalOp(
      'Postgres GeoService.resolveByNearest',
      () =>
        this.regions.query<RegionQueryRow[]>(
          `
      SELECT id, name, type, parent_id,
        ST_Distance(
          center::geography,
          ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
        ) AS distance
      FROM regions
      WHERE center IS NOT NULL
        AND type = '${RegionType.COMMUNITY}'
        AND EXISTS (
          SELECT 1
          FROM regions outline
          WHERE ST_DWithin(
            outline.geometry::geography,
            ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
            $3
          )
        )
      ORDER BY distance ASC, id ASC
      LIMIT 1
      `,
          [longitude, latitude, NEAREST_REGION_MAX_DISTANCE_M],
        ),
    );
    const nearest = rows[0];
    if (!nearest) {
      throw new NotFoundException(
        `No region within ${NEAREST_REGION_MAX_DISTANCE_M / 1000} km of ${latitude}, ${longitude}`,
      );
    }
    return {
      stateId: nearest.parent_id,
      communityId: nearest.id,
    };
  }
}
