import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { BACKEND_ROOT } from '../../common/backend-root';
import { DEFAULT_SEED_DIR } from '../../common/config/env.schema';
import { SeedValidationError } from './seed-validation.error';

/**
 * The one seed directory: `dir` (normally `SEED_DIR`) when given, otherwise
 * `./seeds`. Relative paths resolve against the backend root.
 */
export function resolveSeedDir(dir?: string | null): string {
  const value = dir?.trim() || DEFAULT_SEED_DIR;
  return isAbsolute(value) ? value : resolve(BACKEND_ROOT, value);
}

/**
 * Seed files the application cannot run without (regions, sources, the
 * hazard catalogue with its TTLs): a missing one fails the boot. Every other
 * seed file is optional and a missing one seeds nothing.
 */
export const REQUIRED_SEED_FILES: ReadonlySet<string> = new Set([
  'regions.geo.json',
  'sources.json',
  'threat-types.json',
]);

/**
 * Path of `fileName` in the seed directory; null when an optional file is
 * absent. Throws `SeedValidationError` when a required file is absent.
 */
export function resolveSeedFile(
  fileName: string,
  customDir?: string | null,
): string | null {
  const seedDir = resolveSeedDir(customDir);
  const filePath = resolve(seedDir, fileName);
  if (existsSync(filePath)) {
    return filePath;
  }
  if (REQUIRED_SEED_FILES.has(fileName)) {
    throw new SeedValidationError(
      `${fileName} is missing in ${seedDir}; the application cannot run without it`,
    );
  }
  return null;
}

export function readSeedJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}
