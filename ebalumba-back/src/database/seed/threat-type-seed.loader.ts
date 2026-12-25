import { z } from 'zod';
import { ThreatType } from '../../common/enums';
import { readSeedJson, resolveSeedFile } from './seed-files';
import { SeedValidationError } from './seed-validation.error';

export const THREAT_TYPES_SEED_FILE = 'threat-types.json';

/**
 * How urgently the client announces a new event of a type: `hazard_alarm`
 * (highest-importance notification with sound), `hazard_alert` (notification
 * with sound), `hazard_silent` (notification without sound). The client keeps
 * one notification channel per class.
 */
export const HAZARD_SOUND_CLASSES = [
  'hazard_alarm',
  'hazard_alert',
  'hazard_silent',
] as const;
export type HazardSoundClass = (typeof HAZARD_SOUND_CLASSES)[number];

/** One row of `threat-types.json`: how a hazard type is shown, spoken and expired. */
export interface ThreatTypeSeed {
  type: ThreatType;
  /** Family root of a sub-type (`STORM_HAIL` -> `STORM`); null for roots and flat types. */
  parent: ThreatType | null;
  label: string;
  speechLabel: string;
  /** Material icon name the client renders for this type. */
  icon: string;
  /** Map colour as `#RRGGBB`. */
  color: string;
  ttlMinutes: number;
  defaultSound: HazardSoundClass;
  /** Higher is more severe; orders the catalogue and the client lists. */
  severity: number;
}

const text = z.string().trim().min(1);

const threatTypeSchema = z
  .object({
    type: z.enum(ThreatType),
    parent: z.enum(ThreatType).nullable(),
    label: text,
    speechLabel: text,
    icon: z.string().regex(/^[a-z][a-z0-9_]*$/),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    ttlMinutes: z.number().int().positive(),
    defaultSound: z.enum(HAZARD_SOUND_CLASSES),
    severity: z.number().int().min(0),
  })
  .strict();

/**
 * Validates the catalogue shape and its internal consistency: one row per
 * type, and every parent is a root type listed in the same file.
 */
export function parseThreatTypeSeeds(raw: unknown): ThreatTypeSeed[] {
  const parsed = z.array(threatTypeSchema).safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SeedValidationError(
      `${THREAT_TYPES_SEED_FILE} is invalid at ${issue.path.join('.')}: ${issue.message}`,
    );
  }
  const seeds = parsed.data;
  const byType = new Map<ThreatType, ThreatTypeSeed>();
  for (const seed of seeds) {
    if (byType.has(seed.type)) {
      throw new SeedValidationError(
        `${THREAT_TYPES_SEED_FILE} lists ${seed.type} twice`,
      );
    }
    byType.set(seed.type, seed);
  }
  for (const seed of seeds) {
    if (seed.parent === null) {
      continue;
    }
    const parent = byType.get(seed.parent);
    if (!parent || parent.parent !== null || seed.parent === seed.type) {
      throw new SeedValidationError(
        `${THREAT_TYPES_SEED_FILE}: parent ${seed.parent} of ${seed.type} must be a listed root type`,
      );
    }
  }
  return seeds;
}

/**
 * The hazard catalogue of the seed directory. The file is one of the
 * required seed files: every type needs a TTL before events can expire.
 */
export function loadThreatTypeSeeds(seedDir: string): ThreatTypeSeed[] {
  const filePath = resolveSeedFile(THREAT_TYPES_SEED_FILE, seedDir);
  if (!filePath) {
    throw new SeedValidationError(
      `${THREAT_TYPES_SEED_FILE} is missing from ${seedDir}`,
    );
  }
  return parseThreatTypeSeeds(readSeedJson(filePath));
}
