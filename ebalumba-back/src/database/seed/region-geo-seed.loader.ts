import { z } from 'zod';
import { RegionType } from '../../common/enums';
import type { GeoJsonGeometry, GeoJsonPoint } from '../../geo/geojson.types';
import { readSeedJson, resolveSeedFile } from './seed-files';
import { SeedValidationError } from './seed-validation.error';

export const REGIONS_SEED_FILE = 'regions.geo.json';

export const SETTLEMENT_KINDS = ['city', 'town', 'village'] as const;
export type SettlementKind = (typeof SETTLEMENT_KINDS)[number];

/** Properties of one `regions.geo.json` feature plus its geometry. */
export interface RegionSeedFeature {
  code: string;
  name: string;
  type: RegionType;
  /** Administrative parent: COMMUNITY -> its DISTRICT, SETTLEMENT -> its COMMUNITY. */
  parentCode: string | null;
  isCenter: boolean | null;
  settlementKind: SettlementKind | null;
  coverageParentCode: string | null;
  officialRegionCode: string | null;
  /** Centre settlement of an area region. */
  centerCode: string | null;
  geometry: GeoJsonGeometry | GeoJsonPoint;
}

const position = z.tuple([z.number(), z.number()]);
const ring = z.array(position).min(4);

const geometrySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Polygon'), coordinates: z.array(ring).min(1) }),
  z.object({
    type: z.literal('MultiPolygon'),
    coordinates: z.array(z.array(ring).min(1)).min(1),
  }),
  z.object({ type: z.literal('Point'), coordinates: position }),
]);

const nullableCode = z.string().min(1).nullable();

const featureSchema = z.object({
  type: z.literal('Feature'),
  properties: z.object({
    code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    name: z.string().trim().min(1),
    type: z.enum(RegionType),
    parentCode: nullableCode,
    isCenter: z.boolean().nullable(),
    settlementKind: z.enum(SETTLEMENT_KINDS).nullable(),
    coverageParentCode: nullableCode,
    officialRegionCode: nullableCode,
    centerCode: nullableCode,
  }),
  geometry: geometrySchema,
});

const collectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(featureSchema).min(1),
});

/** Validates the shape of `regions.geo.json`; the tree itself is checked by the parser. */
export function parseRegionSeedFeatures(raw: unknown): RegionSeedFeature[] {
  const parsed = collectionSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SeedValidationError(
      `${REGIONS_SEED_FILE} is invalid at ${issue.path.join('.')}: ${issue.message}`,
    );
  }
  return parsed.data.features.map((feature) => ({
    ...feature.properties,
    geometry: feature.geometry,
  }));
}

/** The region features of the seed directory (a required seed file). */
export function loadRegionSeedFeatures(
  customDir?: string,
): RegionSeedFeature[] | null {
  const filePath = resolveSeedFile(REGIONS_SEED_FILE, customDir);
  return filePath ? parseRegionSeedFeatures(readSeedJson(filePath)) : null;
}
