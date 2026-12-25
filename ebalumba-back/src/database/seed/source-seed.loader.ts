import { z } from 'zod';
import { SourceType } from '../../common/enums';
import { readSeedJson, resolveSeedFile } from './seed-files';
import { SeedValidationError } from './seed-validation.error';

export const SOURCES_SEED_FILE = 'sources.json';

/** OFFICIAL sources may use message structure contracts; COMMUNITY sources may not. */
export const SOURCE_KINDS = ['OFFICIAL', 'COMMUNITY'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** One row of `sources.json`. */
export interface SourceSeed {
  externalId: string;
  name: string;
  type: SourceType;
  kind: SourceKind;
  trustWeight: number;
  /** Region code resolved to `sources.default_region_id` while seeding. */
  defaultRegionCode: string | null;
  enabled: boolean;
  /** Channel signatures, see `Source.signatures`. */
  signatures: string[];
}

const sourceSchema = z
  .object({
    externalId: z.string().trim().min(1),
    name: z.string().trim().min(1),
    type: z.enum(SourceType),
    kind: z.enum(SOURCE_KINDS),
    trustWeight: z.number().min(0).max(1),
    defaultRegionCode: z.string().min(1).nullable().default(null),
    enabled: z.boolean().default(true),
    signatures: z.array(z.string().trim().min(1)).default([]),
  })
  .strict();

export function parseSourceSeeds(raw: unknown): SourceSeed[] {
  const parsed = z.array(sourceSchema).safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SeedValidationError(
      `${SOURCES_SEED_FILE} is invalid at ${issue.path.join('.')}: ${issue.message}`,
    );
  }
  return parsed.data;
}

/** The sources of the seed directory (a required seed file). */
export function loadSourceSeeds(customDir?: string): SourceSeed[] {
  const filePath = resolveSeedFile(SOURCES_SEED_FILE, customDir);
  return filePath ? parseSourceSeeds(readSeedJson(filePath)) : [];
}

export function isOfficialSourceSeed(seed: Pick<SourceSeed, 'kind'>): boolean {
  return seed.kind === 'OFFICIAL';
}
