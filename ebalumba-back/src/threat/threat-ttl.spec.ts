import { ThreatType } from '../common/enums';
import {
  assertThreatTypeTtlConfigs,
  readPositiveIntegerTtl,
  ThreatTypeTtlConfigError,
} from './threat-ttl';

function completeConfigs(
  overrides: Partial<Record<ThreatType, unknown>> = {},
): Array<{ id: ThreatType; defaultTtlMinutes: unknown }> {
  return Object.values(ThreatType).map((id) => ({
    id,
    defaultTtlMinutes: overrides[id] ?? 45,
  }));
}

describe('readPositiveIntegerTtl', () => {
  it('accepts positive integers', () => {
    expect(readPositiveIntegerTtl(1)).toBe(1);
    expect(readPositiveIntegerTtl(45)).toBe(45);
    expect(readPositiveIntegerTtl('30')).toBe(30);
  });

  it('rejects zero, negative, fractional and empty values', () => {
    expect(readPositiveIntegerTtl(0)).toBeNull();
    expect(readPositiveIntegerTtl(-1)).toBeNull();
    expect(readPositiveIntegerTtl(1.5)).toBeNull();
    expect(readPositiveIntegerTtl('1.5')).toBeNull();
    expect(readPositiveIntegerTtl(null)).toBeNull();
    expect(readPositiveIntegerTtl(undefined)).toBeNull();
  });
});

describe('assertThreatTypeTtlConfigs', () => {
  it('accepts a complete catalog of positive integer TTLs', () => {
    expect(() => assertThreatTypeTtlConfigs(completeConfigs())).not.toThrow();
  });

  it('rejects a missing ThreatType config', () => {
    const configs = completeConfigs().filter(
      (config) => config.id !== ThreatType.STORM_WIND,
    );
    expect(() => assertThreatTypeTtlConfigs(configs)).toThrow(
      ThreatTypeTtlConfigError,
    );
    expect(() => assertThreatTypeTtlConfigs(configs)).toThrow(/STORM_WIND/);
  });

  it('rejects a zero, negative or fractional TTL', () => {
    expect(() =>
      assertThreatTypeTtlConfigs(
        completeConfigs({ [ThreatType.STORM_WIND]: 0 }),
      ),
    ).toThrow(/STORM_WIND:0/);
    expect(() =>
      assertThreatTypeTtlConfigs(completeConfigs({ [ThreatType.FLOOD]: -5 })),
    ).toThrow(/FLOOD:-5/);
    expect(() =>
      assertThreatTypeTtlConfigs(completeConfigs({ [ThreatType.STORM]: 1.5 })),
    ).toThrow(/STORM:1.5/);
  });
});
