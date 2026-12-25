import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreatType } from '../../common/enums';
import { resolveSeedDir } from './seed-files';
import { SeedValidationError } from './seed-validation.error';
import {
  loadThreatTypeSeeds,
  parseThreatTypeSeeds,
} from './threat-type-seed.loader';

function row(type: ThreatType, parent: ThreatType | null = null) {
  return {
    type,
    parent,
    label: 'Label',
    speechLabel: 'label',
    icon: 'thunderstorm',
    color: '#123ABC',
    ttlMinutes: 30,
    defaultSound: 'hazard_silent',
    severity: 50,
  };
}

describe('threat type seed loader', () => {
  it('loads the committed catalogue with one row per hazard type', () => {
    const seeds = loadThreatTypeSeeds(resolveSeedDir());

    expect(seeds.map((seed) => seed.type).sort()).toEqual(
      Object.values(ThreatType).sort(),
    );
  });

  it('accepts a sub-type whose parent is a listed root', () => {
    expect(
      parseThreatTypeSeeds([
        row(ThreatType.STORM),
        row(ThreatType.STORM_HAIL, ThreatType.STORM),
      ]).map((seed) => seed.parent),
    ).toEqual([null, ThreatType.STORM]);
  });

  it.each([
    ['an unknown type', [{ ...row(ThreatType.STORM), type: 'METEOR' }]],
    ['a missing field', [{ ...row(ThreatType.STORM), label: undefined }]],
    ['an extra field', [{ ...row(ThreatType.STORM), labelLocal: 'x' }]],
    ['a non-positive TTL', [{ ...row(ThreatType.STORM), ttlMinutes: 0 }]],
    ['a malformed colour', [{ ...row(ThreatType.STORM), color: 'red' }]],
    ['a duplicate type', [row(ThreatType.STORM), row(ThreatType.STORM)]],
    ['an unlisted parent', [row(ThreatType.STORM_HAIL, ThreatType.STORM)]],
    [
      'a parent that is itself a sub-type',
      [
        row(ThreatType.FLOOD),
        row(ThreatType.FLOOD_RIVER, ThreatType.FLOOD),
        row(ThreatType.FLOOD_FLASH, ThreatType.FLOOD_RIVER),
      ],
    ],
  ])('rejects %s', (_case, raw) => {
    expect(() => parseThreatTypeSeeds(raw)).toThrow(SeedValidationError);
  });

  it('fails when the seed directory has no catalogue', () => {
    const dir = mkdtempSync(join(tmpdir(), 'threat-types-'));
    try {
      expect(() => loadThreatTypeSeeds(dir)).toThrow(/threat-types.json/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
