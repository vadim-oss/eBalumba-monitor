import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REGIONS_SEED_FILE } from './region-geo-seed.loader';
import { SOURCES_SEED_FILE } from './source-seed.loader';
import { REQUIRED_SEED_FILES, resolveSeedFile } from './seed-files';
import { THREAT_TYPES_SEED_FILE } from './threat-type-seed.loader';
import { SeedValidationError } from './seed-validation.error';

describe('resolveSeedFile', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ebalumba-seed-files-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('requires the region, source and threat type seeds', () => {
    expect([...REQUIRED_SEED_FILES].sort()).toEqual(
      [REGIONS_SEED_FILE, SOURCES_SEED_FILE, THREAT_TYPES_SEED_FILE].sort(),
    );
    for (const file of REQUIRED_SEED_FILES) {
      expect(() => resolveSeedFile(file, dir)).toThrow(SeedValidationError);
    }
  });

  it('returns null for a missing optional file and the path of a present one', () => {
    expect(resolveSeedFile('location-aliases.json', dir)).toBeNull();
    writeFileSync(join(dir, SOURCES_SEED_FILE), '[]');
    expect(resolveSeedFile(SOURCES_SEED_FILE, dir)).toBe(
      join(dir, SOURCES_SEED_FILE),
    );
  });
});
