import { ThreatType } from '../common/enums';

export class ThreatTypeTtlConfigError extends Error {
  constructor(
    message: string,
    readonly threatType?: ThreatType,
  ) {
    super(message);
    this.name = 'ThreatTypeTtlConfigError';
  }
}

export function readPositiveIntegerTtl(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    return Number(value);
  }
  return null;
}

export interface ThreatTypeTtlConfigRow {
  id: ThreatType;
  defaultTtlMinutes: unknown;
}

export function assertThreatTypeTtlConfigs(
  configs: ThreatTypeTtlConfigRow[],
): void {
  const byId = new Map(configs.map((config) => [config.id, config]));
  const missing: ThreatType[] = [];
  const invalid: Array<{ threatType: ThreatType; defaultTtlMinutes: unknown }> =
    [];

  for (const threatType of Object.values(ThreatType)) {
    const config = byId.get(threatType);
    if (!config) {
      missing.push(threatType);
      continue;
    }
    if (readPositiveIntegerTtl(config.defaultTtlMinutes) === null) {
      invalid.push({
        threatType,
        defaultTtlMinutes: config.defaultTtlMinutes,
      });
    }
  }

  if (missing.length === 0 && invalid.length === 0) {
    return;
  }

  throw new ThreatTypeTtlConfigError(
    [
      'Incomplete ThreatType TTL configuration. Refusing to start.',
      missing.length > 0 ? `missing=[${missing.join(',')}]` : null,
      invalid.length > 0
        ? `invalid=[${invalid
            .map(
              (item) => `${item.threatType}:${String(item.defaultTtlMinutes)}`,
            )
            .join(',')}]`
        : null,
    ]
      .filter((part): part is string => part !== null)
      .join(' '),
  );
}
