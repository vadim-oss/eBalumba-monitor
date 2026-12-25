import { Logger } from '@nestjs/common';
import { OfficialAlertLevel } from '../common/enums';

const OFFICIAL_ALERT_LEVELS = new Set<string>(
  Object.values(OfficialAlertLevel),
);

/**
 * Normalizes stored or provider level values ("Red" / "yellow") into the
 * internal enum. Missing, empty, or unrecognized values give null; an
 * unrecognized non-empty value is logged once per distinct value by each
 * instance, so a contract change cannot pass unnoticed without flooding the
 * log.
 */
export class OfficialAlertLevelNormalizer {
  private readonly logger = new Logger(OfficialAlertLevelNormalizer.name);
  private readonly reportedUnknownLevels = new Set<string>();

  normalize(
    value: string | null | undefined,
    context?: Record<string, unknown>,
  ): OfficialAlertLevel | null {
    if (value === null || value === undefined) {
      return null;
    }

    const normalized = String(value).trim().toUpperCase();
    if (normalized.length === 0) {
      return null;
    }
    if (OFFICIAL_ALERT_LEVELS.has(normalized)) {
      return normalized as OfficialAlertLevel;
    }

    if (!this.reportedUnknownLevels.has(normalized)) {
      this.reportedUnknownLevels.add(normalized);
      this.logger.warn(
        JSON.stringify({
          event: 'official_alert_unknown_alert_level',
          alertLevel: value,
          ...(context ?? {}),
        }),
      );
    }
    return null;
  }
}
