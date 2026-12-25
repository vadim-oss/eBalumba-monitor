import { OfficialAlertType } from '../common/enums';
import {
  OfficialActiveAlertItem,
  OfficialAlertTypeWatermarks,
} from './official-region-alert.interface';

export type OfficialAlertTypeLifecycleKind = 'cleared' | 'activated';

export interface OfficialAlertTypeLifecycleNotice {
  officialRegionCode: string;
  officialAlertType: OfficialAlertType;
  kind: OfficialAlertTypeLifecycleKind;
  at: Date;
}

export function officialAlertTypesPresent(
  alerts: OfficialActiveAlertItem[] | null | undefined,
): Set<OfficialAlertType> {
  return new Set((alerts ?? []).map((item) => item.type));
}

/**
 * A type is cleared only when it disappears from activeAlerts entirely.
 * Red → Yellow of the same type is not a clear. `active=false` alone is not
 * enough when another type remains.
 */
export function detectOfficialAlertTypeChanges(
  previous: OfficialActiveAlertItem[] | null | undefined,
  current: OfficialActiveAlertItem[] | null | undefined,
): { cleared: OfficialAlertType[]; activated: OfficialAlertType[] } {
  const prev = officialAlertTypesPresent(previous);
  const next = officialAlertTypesPresent(current);
  return {
    cleared: [...prev].filter((type) => !next.has(type)),
    activated: [...next].filter((type) => !prev.has(type)),
  };
}

/**
 * One notice per type that started or ended. Each notice is stamped with the
 * time of the last change of its own type (`typeUpdatedAt`), falling back to
 * the region's `at` when that type has no valid watermark.
 */
export function noticesFromOfficialAlertTypeChanges(input: {
  officialRegionCode: string;
  at: Date;
  typeUpdatedAt?: OfficialAlertTypeWatermarks;
  previous: OfficialActiveAlertItem[] | null | undefined;
  current: OfficialActiveAlertItem[] | null | undefined;
}): OfficialAlertTypeLifecycleNotice[] {
  const { cleared, activated } = detectOfficialAlertTypeChanges(
    input.previous,
    input.current,
  );
  const atOf = (type: OfficialAlertType): Date => {
    const watermark = input.typeUpdatedAt?.[type];
    const parsed = watermark ? new Date(watermark) : null;
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed : input.at;
  };
  return [
    ...cleared.map((officialAlertType) => ({
      officialRegionCode: input.officialRegionCode,
      officialAlertType,
      kind: 'cleared' as const,
      at: atOf(officialAlertType),
    })),
    ...activated.map((officialAlertType) => ({
      officialRegionCode: input.officialRegionCode,
      officialAlertType,
      kind: 'activated' as const,
      at: atOf(officialAlertType),
    })),
  ];
}
