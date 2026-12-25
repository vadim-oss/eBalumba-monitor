import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { RegionType } from '../../common/enums';
import { GeoJsonGeometry, GeoJsonPoint } from '../geojson.types';

export type { GeoJsonGeometry, GeoJsonPoint } from '../geojson.types';
export type { GeoJsonPolygon, GeoJsonMultiPolygon } from '../geojson.types';

@Entity('regions')
@Index(['parentId'])
@Index(['type'])
@Index(['officialRegionCode'])
@Index(['threatCoverageParentId'])
export class Region {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column({ type: 'enum', enum: RegionType })
  type: RegionType;

  @Column({ name: 'parent_id', type: 'uuid', nullable: true })
  parentId: string | null;

  @ManyToOne(() => Region, { nullable: true })
  @JoinColumn({ name: 'parent_id' })
  parent?: Region | null;

  /**
   * Directed threat-relevance parent. Independent of administrative parentId.
   * A city-state such as Arcadia City stays RegionType.STATE and inherits only
   * STATE-scoped events of this parent (never COMMUNITY-scoped events).
   */
  @Column({ name: 'threat_coverage_parent_id', type: 'uuid', nullable: true })
  threatCoverageParentId: string | null;

  @ManyToOne(() => Region, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'threat_coverage_parent_id' })
  threatCoverageParent?: Region | null;

  @Column({ name: 'code', type: 'varchar', nullable: true })
  code: string | null;

  /**
   * Code under which official alert providers address this region. Seeded
   * equal to `code`; kept separate so an external catalogue could diverge.
   */
  @Column({ name: 'official_region_code', type: 'varchar', nullable: true })
  officialRegionCode: string | null;

  /** Normalized name of the district (COMMUNITY and DISTRICT rows). */
  @Column({ name: 'district_name', type: 'varchar', nullable: true })
  districtName: string | null;

  /**
   * COMMUNITY only: its district (a DISTRICT region). The administrative
   * parent (`parentId`) stays the state.
   */
  @Column({ name: 'district_id', type: 'uuid', nullable: true })
  districtId?: string | null;

  @ManyToOne(() => Region, { nullable: true })
  @JoinColumn({ name: 'district_id' })
  district?: Region | null;

  /** Name of the community's centre settlement (COMMUNITY only). */
  @Column({ name: 'center_name', type: 'varchar', nullable: true })
  centerName?: string | null;

  /** Settlement kind of the community centre: city, town or village. */
  @Column({ name: 'center_place_type', type: 'varchar', nullable: true })
  centerPlaceType?: string | null;

  /** Seed code of the community centre settlement. */
  @Column({ name: 'center_code', type: 'varchar', nullable: true })
  centerCode?: string | null;

  /**
   * Outline as a PostGIS geometry (SRID 4326) with a GiST index for point
   * lookups. TypeORM writes and reads it as a GeoJSON object.
   */
  @Index({ spatial: true })
  @Column({
    type: 'geometry',
    spatialFeatureType: 'Geometry',
    srid: 4326,
    nullable: true,
  })
  geometry: GeoJsonGeometry | null;

  /** Centre point as a PostGIS point (SRID 4326), read as GeoJSON. */
  @Column({
    type: 'geometry',
    spatialFeatureType: 'Point',
    srid: 4326,
    nullable: true,
  })
  center: GeoJsonPoint | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
