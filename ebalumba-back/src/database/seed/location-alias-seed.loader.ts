import { z } from 'zod';
import { AliasKind, RegionType } from '../../common/enums';
import { normalizeAliasPhrase } from '../../geo/location-alias-phrase';
import type { RegionSeedFeature } from './region-geo-seed.loader';
import { readSeedJson, resolveSeedFile } from './seed-files';
import { SeedValidationError } from './seed-validation.error';

export const LOCATION_ALIASES_SEED_FILE = 'location-aliases.json';

/** Alias kinds of `location-aliases.json`. */
export const SEED_ALIAS_KINDS = [
  'NAME',
  'NICKNAME',
  'ABBREVIATION',
  'COLLOQUIAL',
  'MISSPELLING',
] as const;
export type SeedAliasKind = (typeof SEED_ALIAS_KINDS)[number];

/** One row of `location-aliases.json`. */
export interface LocationAliasSeedRow {
  phrase: string;
  regionCode: string;
  kind: SeedAliasKind;
  confidence: number;
}

/**
 * An alias ready to be written: it targets an area region (a settlement
 * alias targets the settlement's community and carries its kind and centre
 * flag, which the location tiers rank on).
 */
export interface LocationAliasSeed {
  phrase: string;
  normalizedPhrase: string;
  regionCode: string;
  kind: AliasKind;
  confidence: number;
  settlementPlaceType: string | null;
  isCommunityCenter: boolean | null;
}

const rowSchema = z
  .object({
    phrase: z.string().trim().min(1),
    regionCode: z.string().min(1),
    kind: z.enum(SEED_ALIAS_KINDS),
    confidence: z.number().gt(0).max(1),
  })
  .strict();

const KIND_BY_SEED_KIND: Record<SeedAliasKind, AliasKind> = {
  NAME: AliasKind.NAME,
  NICKNAME: AliasKind.NICKNAME,
  ABBREVIATION: AliasKind.ABBREVIATION,
  COLLOQUIAL: AliasKind.COLLOQUIAL,
  MISSPELLING: AliasKind.MISSPELLING,
};

export function parseLocationAliasSeedRows(
  raw: unknown,
): LocationAliasSeedRow[] {
  const parsed = z.array(rowSchema).safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SeedValidationError(
      `${LOCATION_ALIASES_SEED_FILE} is invalid at ${issue.path.join('.')}: ${issue.message}`,
    );
  }
  return parsed.data;
}

/** The alias rows of the seed directory; empty when the file is absent. */
export function loadLocationAliasSeedRows(
  customDir?: string,
): LocationAliasSeedRow[] {
  const filePath = resolveSeedFile(LOCATION_ALIASES_SEED_FILE, customDir);
  return filePath ? parseLocationAliasSeedRows(readSeedJson(filePath)) : [];
}

/**
 * Resolves alias rows against the region features. A row for a settlement
 * becomes a SETTLEMENT alias of its community. When several rows land on the
 * same phrase and region (a community and its namesake centre), the senior
 * one is kept: a centre over a non-centre, a larger settlement kind over a
 * smaller one, a settlement over a plain name. Rows naming an unknown region
 * fail the seed.
 */
export function resolveLocationAliasSeeds(
  rows: readonly LocationAliasSeedRow[],
  features: readonly RegionSeedFeature[],
): LocationAliasSeed[] {
  const byCode = new Map(features.map((feature) => [feature.code, feature]));
  const byKey = new Map<string, LocationAliasSeed>();
  for (const row of rows) {
    const feature = byCode.get(row.regionCode);
    if (!feature) {
      throw new SeedValidationError(
        `alias "${row.phrase}" points at unknown region ${row.regionCode}`,
      );
    }
    const seed = toAliasSeed(row, feature);
    const key = `${seed.normalizedPhrase}|${seed.regionCode}`;
    const current = byKey.get(key);
    byKey.set(key, current ? seniorAlias(current, seed) : seed);
  }
  return [...byKey.values()];
}

/** Rows of `location-aliases.json` resolved against `regions.geo.json`. */
export function loadLocationAliasSeeds(
  features: readonly RegionSeedFeature[],
  customDir?: string,
): LocationAliasSeed[] {
  return resolveLocationAliasSeeds(
    loadLocationAliasSeedRows(customDir),
    features,
  );
}

function toAliasSeed(
  row: LocationAliasSeedRow,
  feature: RegionSeedFeature,
): LocationAliasSeed {
  const base = {
    phrase: row.phrase,
    normalizedPhrase: normalizeAliasPhrase(row.phrase),
    confidence: row.confidence,
  };
  if (feature.type !== RegionType.SETTLEMENT) {
    return {
      ...base,
      regionCode: feature.code,
      kind: KIND_BY_SEED_KIND[row.kind],
      settlementPlaceType: null,
      isCommunityCenter: null,
    };
  }
  return {
    ...base,
    regionCode: feature.parentCode as string,
    kind:
      row.kind === 'NAME' ? AliasKind.SETTLEMENT : KIND_BY_SEED_KIND[row.kind],
    settlementPlaceType: feature.settlementKind,
    isCommunityCenter: feature.isCenter === true,
  };
}

const SETTLEMENT_KIND_RANK = ['city', 'town', 'village'];

function seniorAlias(
  left: LocationAliasSeed,
  right: LocationAliasSeed,
): LocationAliasSeed {
  const rank = (seed: LocationAliasSeed): number[] => [
    seed.isCommunityCenter === true ? 0 : 1,
    seed.settlementPlaceType
      ? SETTLEMENT_KIND_RANK.indexOf(seed.settlementPlaceType)
      : SETTLEMENT_KIND_RANK.length,
    -seed.confidence,
  ];
  const [a, b] = [rank(left), rank(right)];
  const index = a.findIndex((value, position) => value !== b[position]);
  return index >= 0 && b[index] < a[index] ? right : left;
}
